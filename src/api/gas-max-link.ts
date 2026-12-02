/**
 * Привязка MAX к сотруднику с сайта (обратная связь 02.12): GET `/api/gas/max-link` —
 * подключён ли MAX у вошедшего; POST `{ userId? }` — одноразовая ссылка на бота с кодом.
 *
 * Себе ссылку берёт любой вошедший («Ещё» → «Бот MAX»), другому человеку — только
 * администратор («Люди и вход»). Права проверяет сервер (ADR-012). Код живёт 72 часа, бот
 * гасит его при первом запуске (`redeemInvite`). Ник бота: `MAX_BOT_USERNAME` или `GET /me`.
 */
import { maxApi, type MaxEnv } from "@/adapters/gas-ops/max/channel";
import type { GasStore } from "@/adapters/gas-ops/store";
import {
  INVITE_TTL_HOURS,
  createInvite,
  inviteCode,
  inviteUrl,
  type MaxLink,
} from "@/domain/gas-ops/max-link";

export interface MaxLinkDeps {
  env: MaxEnv;
  store: GasStore | null;
  userId: string | null;
  links: (() => Promise<MaxLink[]>) | null;
  saveLinks: ((links: MaxLink[]) => Promise<void>) | null;
  now: () => string;
  random?: (n: number) => Uint8Array;
  fetch?: typeof fetch;
}

export type MaxLinkStatus =
  { configured: false } | { configured: true; linked: boolean; linkedAt: string | null };

export interface MaxLinkIssued {
  link: string;
  code: string;
  hours: number;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

let cachedName: { token: string; name: string } | null = null;

/** Ник бота для ссылки: из окружения или у MAX (`GET /me`), один раз на процесс */
export async function maxBotName(env: MaxEnv, http: typeof fetch = fetch): Promise<string | null> {
  const fixed = env["MAX_BOT_USERNAME"]?.trim().replace(/^@/, "");
  if (fixed) return fixed;
  const token = env["MAX_BOT_TOKEN"]?.trim() ?? "";
  if (!token) return null;
  if (cachedName?.token === token) return cachedName.name;
  try {
    const response = await http(`${maxApi(env)}/me`, { headers: { Authorization: token } });
    if (!response.ok) return null;
    const name = ((await response.json()) as { username?: unknown }).username;
    if (typeof name !== "string" || !name) return null;
    cachedName = { token, name };
    return name;
  } catch {
    return null;
  }
}

const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export async function maxLinkResponse(request: Request, deps: MaxLinkDeps): Promise<Response> {
  if (!deps.store || !deps.links || !deps.saveLinks)
    return json(501, { reason: "Рабочая база не подключена" });
  if (!deps.userId) return json(401, { reason: "Войдите, чтобы продолжить" });
  const users = (await deps.store.read()).users;
  const actor = users.find((u) => u.id === deps.userId);
  if (!actor) return json(401, { reason: "Войдите, чтобы продолжить" });
  const configured = !!deps.env["MAX_BOT_TOKEN"]?.trim();

  if (request.method === "GET") {
    if (!configured) return json(200, { configured: false } satisfies MaxLinkStatus);
    const mine = (await deps.links()).find(
      (l) => l.userId === actor.id && l.maxUserId !== null && !l.maxUserId.startsWith("tg:"),
    );
    return json(200, {
      configured: true,
      linked: !!mine,
      linkedAt: mine?.linkedAt ?? null,
    } satisfies MaxLinkStatus);
  }

  if (!configured) return json(409, { reason: "Бот MAX не подключён на сервере" });
  let target = actor.id;
  try {
    const body = (await request.json()) as { userId?: unknown } | null;
    if (typeof body?.userId === "string" && body.userId) target = body.userId;
  } catch {
    // пустое тело: ссылка себе
  }
  if (target !== actor.id && actor.role !== "admin") {
    return json(403, { reason: "Ссылку для другого человека выдаёт администратор" });
  }
  if (!users.some((u) => u.id === target)) return json(404, { reason: "Человек не найден" });

  const name = await maxBotName(deps.env, deps.fetch);
  if (!name) return json(502, { reason: "MAX не назвал ник бота: проверьте токен" });
  const links = await deps.links();
  const taken = new Set(links.map((l) => l.inviteCode));
  let code = inviteCode(deps.random ?? randomBytes);
  while (taken.has(code)) code = inviteCode(deps.random ?? randomBytes);
  const invite = createInvite({
    id: `maxl-${code.toLowerCase()}-${Date.now().toString(36)}`,
    userId: target,
    createdBy: actor.id,
    now: deps.now(),
    code,
  });
  await deps.saveLinks([...links, invite]);
  return json(200, {
    link: inviteUrl(name, code),
    code,
    hours: INVITE_TTL_HOURS,
  } satisfies MaxLinkIssued);
}

/** Вход маршрута: окружение, база и сессия сервера */
export async function maxLinkRequest(request: Request): Promise<Response> {
  const [{ gasServerStore, gasServerDriver, appTimeZone }, { sessionActorId }, { localNow }] =
    await Promise.all([import("./gas-server-store"), import("./session"), import("./gas-max")]);
  const [store, db] = await Promise.all([gasServerStore(), gasServerDriver()]);
  let links: MaxLinkDeps["links"] = null;
  let saveLinks: MaxLinkDeps["saveLinks"] = null;
  if (db) {
    const { createMessengerDb } = await import("@/adapters/gas-ops/messenger-db");
    const state = createMessengerDb(db, { timeZone: appTimeZone() });
    links = () => state.links();
    saveLinks = (next) => state.saveLinks(next);
  }
  return maxLinkResponse(request, {
    env: process.env,
    store,
    userId: await sessionActorId(),
    links,
    saveLinks,
    now: () => localNow(appTimeZone()),
  });
}
