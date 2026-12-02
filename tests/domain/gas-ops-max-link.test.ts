import { describe, expect, test } from "bun:test";
import { createMessengerMemory } from "@/adapters/gas-ops/max/memory";
import { getServerSnapshot } from "@/adapters/gas-ops/state";
import type { GasStore } from "@/adapters/gas-ops/store";
import { maxLinkResponse, type MaxLinkDeps } from "@/api/gas-max-link";
import { HELP_TEXT, handleInbound, type MaxDeps } from "@/api/gas-max";
import { createInvite, redeemInvite, type MaxLink } from "@/domain/gas-ops/max-link";
import type { GasOpsSnapshot } from "@/ports/gas-ops";
import type { InboundEvent, OutboundMessage, OutboundMessenger } from "@/ports/messenger";

/** Привязка MAX с сайта, справка и уведомление проверяющим (обратная связь 02.12) */

const NOW = "2026-10-03T18:05:00";

function memoryStore(): GasStore & { now(): GasOpsSnapshot } {
  let state = structuredClone(getServerSnapshot());
  return {
    read: async () => state,
    update: async (change) => (state = change(state)),
    now: () => state,
  };
}

function linkDeps(userId: string | null, env: Record<string, string> = {}) {
  let links: MaxLink[] = [];
  const calls: string[] = [];
  const deps: MaxLinkDeps = {
    env: { MAX_BOT_TOKEN: "t-1", ...env },
    store: memoryStore(),
    userId,
    links: async () => links,
    saveLinks: async (next) => {
      links = next;
    },
    now: () => NOW,
    random: (n) => Uint8Array.from({ length: n }, (_, i) => i * 7 + 3),
    fetch: (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ username: "gaz_bot" }));
    }) as unknown as typeof fetch,
  };
  return { deps, links: () => links, calls };
}

const post = (body: unknown = {}) =>
  new Request("https://gaika.test/api/gas/max-link", {
    method: "POST",
    body: JSON.stringify(body),
  });
const get = () => new Request("https://gaika.test/api/gas/max-link");

describe("ссылка на бота MAX с сайта", () => {
  test("себе: ссылка max.ru с кодом, приглашение сохранено, бот гасит его при запуске", async () => {
    const { deps, links } = linkDeps("u-foreman-1");
    const response = await maxLinkResponse(post(), deps);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { link: string; code: string; hours: number };
    expect(body.link).toBe(`https://max.ru/gaz_bot?start=${body.code}`);
    expect(body.hours).toBe(72);
    expect(links()).toHaveLength(1);
    expect(links()[0]).toMatchObject({ userId: "u-foreman-1", createdBy: "u-foreman-1" });
    const redeemed = redeemInvite(links(), { code: body.code, maxUserId: "555", now: NOW });
    expect(redeemed.ok).toBe(true);
  });

  test("ник бота из MAX_BOT_USERNAME: в MAX не ходим", async () => {
    const { deps, calls } = linkDeps("u-foreman-1", { MAX_BOT_USERNAME: "@id1_bot" });
    const body = (await (await maxLinkResponse(post(), deps)).json()) as { link: string };
    expect(body.link).toMatch(/^https:\/\/max\.ru\/id1_bot\?start=/);
    expect(calls).toHaveLength(0);
  });

  test("другому человеку — только администратор", async () => {
    const foreman = linkDeps("u-foreman-1");
    expect((await maxLinkResponse(post({ userId: "u-manager" }), foreman.deps)).status).toBe(403);
    const admin = linkDeps("u-admin");
    const ok = await maxLinkResponse(post({ userId: "u-foreman-1" }), admin.deps);
    expect(ok.status).toBe(200);
    expect(admin.links()[0]).toMatchObject({ userId: "u-foreman-1", createdBy: "u-admin" });
  });

  test("без входа 401, без токена канал выключен, без базы 501", async () => {
    expect((await maxLinkResponse(post(), linkDeps(null).deps)).status).toBe(401);
    const off = linkDeps("u-foreman-1");
    off.deps.env = {};
    expect(await (await maxLinkResponse(get(), off.deps)).json()).toEqual({ configured: false });
    expect((await maxLinkResponse(post(), off.deps)).status).toBe(409);
    const nodb = linkDeps("u-foreman-1");
    nodb.deps.links = null;
    expect((await maxLinkResponse(get(), nodb.deps)).status).toBe(501);
  });

  test("статус: подключён после привязки, Telegram не считается", async () => {
    const { deps } = linkDeps("u-foreman-1");
    expect(await (await maxLinkResponse(get(), deps)).json()).toEqual({
      configured: true,
      linked: false,
      linkedAt: null,
    });
    const linked: MaxLink = {
      ...createInvite({
        id: "l1",
        userId: "u-foreman-1",
        createdBy: "u-admin",
        now: NOW,
        code: "ABCD2345",
      }),
      maxUserId: "555",
      linkedAt: NOW,
    };
    deps.links = async () => [linked];
    expect(await (await maxLinkResponse(get(), deps)).json()).toEqual({
      configured: true,
      linked: true,
      linkedAt: NOW,
    });
    deps.links = async () => [{ ...linked, maxUserId: "tg:1" }];
    expect(await (await maxLinkResponse(get(), deps)).json()).toMatchObject({ linked: false });
  });
});

describe("бот: справка и уведомление проверяющим", () => {
  const linked = (code: string, userId: string, maxUserId: string | null): MaxLink => ({
    ...createInvite({ id: `l-${code}`, userId, createdBy: "u-admin", now: NOW, code }),
    maxUserId,
    linkedAt: maxUserId ? NOW : null,
  });

  function setup() {
    const store = memoryStore();
    const state = createMessengerMemory([
      linked("ABCD2345", "u-foreman-1", null),
      linked("MNGR2345", "u-manager", "max-manager"),
    ]);
    const sent: OutboundMessage[] = [];
    const messenger: OutboundMessenger = {
      channel: "demo",
      send: async (message) => {
        sent.push(message);
        return { ok: true, sentAt: NOW };
      },
    };
    const deps: MaxDeps = {
      store,
      state,
      messenger,
      now: () => NOW,
      siteUrl: "https://gaika.test/",
    };
    let n = 0;
    const event = (kind: InboundEvent["kind"], payload: string): InboundEvent => ({
      channel: "demo",
      externalId: `ev-${++n}`,
      channelUserId: "max-1",
      chatId: "chat-1",
      kind,
      payload,
      callbackId: null,
    });
    const press = (label: string | RegExp) => {
      const last = sent.filter((m) => m.toUserId !== "u-manager").at(-1)!;
      const button = last.buttons.find(
        (b) =>
          "callback" in b && (typeof label === "string" ? b.label === label : label.test(b.label)),
      );
      if (!button || !("callback" in button)) throw new Error(`Нет кнопки ${label}`);
      return handleInbound(deps, event("callback", button.callback));
    };
    return { deps, sent, event, press, store };
  }

  test("/help: справка и кнопки текущего шага", async () => {
    const { deps, sent, event } = setup();
    await handleInbound(deps, event("start", "ABCD2345"));
    await handleInbound(deps, event("text", "/help"));
    expect(sent.at(-1)!.text.startsWith(HELP_TEXT)).toBe(true);
    expect(sent.at(-1)!.buttons.length).toBeGreaterThan(0);
  });

  test("запись из бота ждёт проверки: менеджеру с MAX уходит сообщение со ссылкой", async () => {
    const { deps, sent, event, press, store } = setup();
    await handleInbound(deps, event("start", "ABCD2345"));
    await press("Внести время");
    await press(/ОБ-101/);
    await press(/^Сегодня/);
    await press("08:00–17:00");
    await press("60 мин");
    await press("Отправить");
    const created = store.now().entries.at(-1)!;
    const note = sent.find((m) => m.toUserId === "u-manager");
    expect(note?.text).toContain(created.number);
    expect(note?.text).toMatch(/ждёт проверки/);
    expect(note?.buttons).toEqual([
      { label: "Открыть проверку", to: "https://gaika.test/gas/moderation" },
    ]);
  });
});
