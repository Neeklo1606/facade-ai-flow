import { describe, expect, test } from "bun:test";
import { createMessengerMemory } from "@/adapters/gas-ops/max/memory";
import { getServerSnapshot } from "@/adapters/gas-ops/state";
import type { GasStore } from "@/adapters/gas-ops/store";
import { asStart, handleInbound, officeReply, type MaxDeps } from "@/api/gas-max";
import {
  botReply,
  botStep,
  initialBotState,
  summaryOf,
  type BotContext,
  type BotEvent,
  type BotState,
} from "@/domain/gas-ops/bot-dialog";
import {
  channelReply,
  createInvite,
  workingDaysBack,
  type MaxLink,
} from "@/domain/gas-ops/max-link";
import type { TimeEntry } from "@/domain/gas-ops/model";
import type { GasOpsSnapshot } from "@/ports/gas-ops";
import type { InboundEvent, OutboundMessage, OutboundMessenger } from "@/ports/messenger";

/**
 * Бот в MAX без тупиков (ADR-102, проверка перед показом 04.12): команда меню и «меню»
 * возвращают в начало, после «Отправлено» новая запись не теряется, «Назад» и «В начало»
 * на каждом шаге, дни по настоящему календарю, объекты бригады без назначения на день,
 * правка дня и объекта доходит до порта, менеджеру бот отвечает меню со ссылками.
 */

const TODAY = "2026-12-04";
const key = (k: string): BotEvent => ({ type: "key", key: k });

function context(over: Partial<BotContext> = {}): BotContext {
  let n = 0;
  return {
    speakerName: "Вася",
    brigadeId: "brg-a",
    today: TODAY,
    yesterday: "2026-12-03",
    recentDays: workingDaysBack(TODAY, 4),
    dayObjects: [],
    allowed: [
      { id: "obj-a", label: "ул. Победы, 231", code: "A" },
      { id: "obj-b", label: "ул. Победы, 24 В", code: "B" },
    ],
    entries: [],
    crewSize: 3,
    newKey: () => `key-${++n}`,
    ...over,
  };
}

function run(ctx: BotContext, events: BotEvent[], from?: BotState) {
  let state = from ?? initialBotState(ctx);
  let effect: unknown = null;
  for (const event of events) {
    const step = botStep(state, event, ctx);
    state = step.state;
    effect = step.effect;
  }
  return { state, effect };
}

const ids = (ctx: BotContext, state: BotState) =>
  botReply(state, ctx).groups.flatMap((g) => g.keys.map((k) => k.id));

describe("диалог бота: навигация и дни", () => {
  test("без назначений на сегодня кнопками идут все объекты бригады", () => {
    const ctx = context();
    const { state } = run(ctx, [key("enter")]);
    expect(ids(ctx, state)).toEqual(
      expect.arrayContaining(["obj:obj-a", "obj:obj-b", "search", "back", "home"]),
    );
  });

  test("у бригады нет объектов — бот говорит, где их назначают, без пустого поиска", () => {
    const ctx = context({ allowed: [] });
    const { state } = run(ctx, [key("enter")]);
    const reply = botReply(state, ctx);
    expect(reply.text).toMatch(/Менеджер назначает бригаду на объект/);
    expect(ids(ctx, state)).not.toContain("search");
  });

  test("«Назад» возвращает к прошлому вопросу с прежними значениями, «В начало» — к приветствию", () => {
    const ctx = context();
    const { state } = run(ctx, [key("enter"), key("obj:obj-a"), key("day:today")]);
    expect(state.stage.kind).toBe("time");
    const back = run(ctx, [key("back")], state).state;
    expect(back.stage.kind).toBe("day");
    expect(back.draft.objectId).toBe("obj-a");
    const home = run(ctx, [key("home")], back).state;
    expect(home.stage.kind).toBe("hello");
    expect(home.draft.objectId).toBeNull();
  });

  test("дни — по календарю: в понедельник «вчера» — суббота, кнопки на четыре рабочих дня", () => {
    expect(workingDaysBack("2026-12-07", 4)).toEqual([
      "2026-12-07",
      "2026-12-05",
      "2026-12-04",
      "2026-12-03",
    ]);
    const ctx = context();
    const { state } = run(ctx, [key("enter"), key("obj:obj-a")]);
    const labels = botReply(state, ctx).groups.flatMap((g) => g.keys.map((k) => k.label));
    expect(labels.slice(0, 4)).toEqual([
      "Сегодня, 04.12",
      "Вчера, 03.12",
      "Ср, 02.12",
      "Вт, 01.12",
    ]);
    const picked = run(ctx, [key("day:2026-12-02")], state).state;
    expect(picked.draft.day).toBe("2026-12-02");
    expect(summaryOf({ ...picked, draft: { ...picked.draft } }, ctx).rows).toContainEqual([
      "День",
      "Ср, 02.12",
    ]);
  });

  test("после «Отправлено» набранное время — новая запись с новым ключом", () => {
    const ctx = context();
    const sent = run(ctx, [
      key("enter"),
      key("obj:obj-a"),
      key("day:today"),
      key("range:480-1020"),
      key("break:60"),
      key("send"),
      { type: "sent", number: "ГЗ-00002" },
    ]).state;
    expect(sent.stage.kind).toBe("done");
    const { state, effect } = run(
      ctx,
      [{ type: "text", text: "с 9 до 12" }, key("yes"), key("obj:obj-b"), key("day:today")],
      sent,
    );
    expect(state.draft.clientKey).not.toBe("key-1");
    expect(state.draft.editId).toBeNull();
    expect(effect).toBeNull();
  });

  test("правка записи в боте отправляет и день, и объект, а не только время", () => {
    const entry: TimeEntry = {
      id: "en-1",
      number: "ГЗ-00001",
      day: TODAY,
      brigadeId: "brg-a",
      employeeId: null,
      objectId: "obj-a",
      startMinutes: 480,
      endMinutes: 1020,
      breakMinutes: 60,
      minutes: 480,
      amountRub: null,
      status: "pending",
      createdBy: "u-f",
      createdAt: `${TODAY}T18:00:00`,
      reviewedBy: null,
      reviewedAt: null,
      comment: null,
      source: "mock",
    };
    const ctx = context({ entries: [entry] });
    const { effect } = run(ctx, [
      key("mine"),
      key("edit:en-1"),
      { type: "text", text: "вчера" },
      key("break:0"),
      key("send"),
    ]);
    expect(effect).toMatchObject({
      kind: "update",
      id: "en-1",
      day: "2026-12-03",
      objectId: "obj-a",
      breakMinutes: 0,
    });
  });

  test("кнопка голоса не уходит в мессенджер: там её некому разобрать", () => {
    const ctx = context();
    const { state } = run(ctx, [key("enter")]);
    const reply = channelReply(botReply(state, ctx), state, ctx);
    expect(reply.buttons.map((b) => b.callback)).not.toContain("voice");
    expect(reply.buttons.map((b) => b.label)).toContain("Назад");
  });
});

/* ---------------------------------------------------------------- Обработчик MAX */

const NOW = "2026-10-03T18:05:00";

function setup(links: MaxLink[]) {
  let snapshot = structuredClone(getServerSnapshot());
  const store: GasStore & { now(): GasOpsSnapshot } = {
    read: async () => snapshot,
    update: async (change) => (snapshot = change(snapshot)),
    now: () => snapshot,
  };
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
    state: createMessengerMemory(links),
    messenger,
    now: () => NOW,
    siteUrl: "https://gaika.example",
  };
  let counter = 0;
  const event = (kind: InboundEvent["kind"], payload: string): InboundEvent => ({
    channel: "demo",
    externalId: `ev-${++counter}`,
    channelUserId: "max-1",
    chatId: "chat-1",
    kind,
    payload,
    callbackId: null,
  });
  const press = (label: string | RegExp) => {
    const last = sent.at(-1)!;
    const button = last.buttons.find(
      (b) =>
        "callback" in b && (typeof label === "string" ? b.label === label : label.test(b.label)),
    );
    if (!button || !("callback" in button)) throw new Error(`Нет кнопки ${label}`);
    return handleInbound(deps, event("callback", button.callback));
  };
  return { store, sent, deps, event, press };
}

const invite = (code: string, userId: string) =>
  createInvite({ id: `ml-${code}`, userId, createdBy: "u-manager", now: NOW, code });

describe("обработчик MAX: меню, сброс, вторая запись", () => {
  test("«/start», «/start КОД», «меню», «отмена» — запуск; обычный текст — текст", () => {
    const base: InboundEvent = {
      channel: "max",
      externalId: "m-1",
      channelUserId: "1",
      chatId: null,
      kind: "text",
      payload: "",
      callbackId: null,
    };
    expect(asStart({ ...base, payload: "/start" })).toMatchObject({ kind: "start", payload: "" });
    expect(asStart({ ...base, payload: "/start ABCD2345" })).toMatchObject({
      kind: "start",
      payload: "ABCD2345",
    });
    expect(asStart({ ...base, payload: "Меню" })).toMatchObject({ kind: "start" });
    expect(asStart({ ...base, payload: "отмена" })).toMatchObject({ kind: "start" });
    expect(asStart({ ...base, payload: "с 8 до 17" })).toMatchObject({ kind: "text" });
  });

  test("«/start» посреди поиска возвращает к приветствию, а не ищет адрес «/start»", async () => {
    const { deps, event, sent, press } = setup([invite("ABCD2345", "u-foreman-1")]);
    await handleInbound(deps, event("start", "ABCD2345"));
    await press("Внести время");
    await press("Другой адрес");
    await handleInbound(deps, event("text", "/start"));
    expect(sent.at(-1)!.text).toMatch(/Добрый день/);
    expect(sent.at(-1)!.buttons.map((b) => b.label)).toContain("Внести время");
  });

  test("после «Отправлено» вторая запись фразой сохраняется отдельно", async () => {
    const { deps, event, store, press, sent } = setup([invite("ABCD2345", "u-foreman-1")]);
    await handleInbound(deps, event("start", "ABCD2345"));
    const before = store.now().entries.length;
    await press("Внести время");
    await press(/ОБ-101/);
    await press(/^Сегодня/);
    await press("08:00–17:00");
    await press("60 мин");
    await press("Отправить");
    expect(store.now().entries.length).toBe(before + 1);
    await handleInbound(deps, event("text", "с 5 до 7"));
    await press("Верно");
    if (sent.at(-1)!.buttons.some((b) => /ОБ-101/.test(b.label))) await press(/ОБ-101/);
    if (sent.at(-1)!.buttons.some((b) => /^Сегодня/.test(b.label))) await press(/^Сегодня/);
    await press("0 мин");
    await press("Отправить");
    expect(store.now().entries.length).toBe(before + 2);
  });

  test("менеджеру бот отвечает меню: сколько ждёт проверки и ссылки на сайт", async () => {
    const { deps, event, sent } = setup([invite("MNGR2345", "u-manager")]);
    expect(await handleInbound(deps, event("start", "MNGR2345"))).toEqual({
      status: "not-foreman",
    });
    const reply = sent.at(-1)!;
    expect(reply.text).toMatch(/Ждут проверки: \d+/);
    expect(reply.buttons.map((b) => ("to" in b ? b.to : ""))).toContain(
      "https://gaika.example/gas/moderation",
    );
    const office = officeReply(getServerSnapshot(), "u-manager", undefined);
    expect(office.buttons).toEqual([]);
  });
});
