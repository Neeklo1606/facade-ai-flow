/**
 * Настройка бота MAX на сервере (обратная связь 02.12): меню команд и подписка вебхука.
 *   MAX_BOT_TOKEN=… MAX_WEBHOOK_SECRET=… PUBLIC_URL=https://домен bun scripts/max-setup.ts
 * Повторный запуск безопасен: подписка на тот же адрес заменяется, меню перезаписывается.
 * Токен в вывод не попадает. Шаги сверены с dev.max.ru 02.12.2026: PATCH /me/commands,
 * POST /subscriptions (`url`, `update_types`, `secret`).
 */
import { MAX_WEBHOOK_PATH, isMaxSecret, maxApi } from "../src/adapters/gas-ops/max/channel";

const env = process.env;
const token = env["MAX_BOT_TOKEN"]?.trim() ?? "";
const secret = env["MAX_WEBHOOK_SECRET"]?.trim() ?? "";
const site = env["PUBLIC_URL"]?.trim().replace(/\/+$/, "") ?? "";
if (!token || !site) {
  console.error("Нужны MAX_BOT_TOKEN и PUBLIC_URL");
  process.exit(1);
}
if (!isMaxSecret(secret)) {
  console.error("MAX_WEBHOOK_SECRET: 5-256 символов, латиница, цифры и дефис");
  process.exit(1);
}
const api = maxApi(env);
const call = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { Authorization: token, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await response.json().catch(() => null)) as unknown;
  return { status: response.status, data };
};

const me = await call("GET", "/me");
if (me.status !== 200) {
  console.error(`MAX не принял токен: ${me.status}`);
  process.exit(1);
}
console.log(`Бот: @${(me.data as { username?: string }).username ?? "?"}`);

const commands = await call("PATCH", "/me/commands", {
  commands: [
    { name: "start", description: "Начать: внести время бригады" },
    { name: "help", description: "Что умеет бот" },
  ],
});
console.log(`Меню команд: ${commands.status === 200 ? "записано" : `ошибка ${commands.status}`}`);

const url = `${site}${MAX_WEBHOOK_PATH}`;
const subs = await call("GET", "/subscriptions");
const list = ((subs.data as { subscriptions?: { url?: string }[] } | null)?.subscriptions ?? [])
  .map((s) => s.url)
  .filter((u): u is string => !!u && u !== url);
for (const old of list) {
  const removed = await call("DELETE", `/subscriptions?url=${encodeURIComponent(old)}`);
  console.log(`Снята старая подписка ${old}: ${removed.status}`);
}
const sub = await call("POST", "/subscriptions", {
  url,
  update_types: ["bot_started", "message_created", "message_callback"],
  secret,
});
console.log(
  `Подписка ${url}: ${sub.status === 200 ? "есть" : `ошибка ${sub.status} ${JSON.stringify(sub.data)}`}`,
);
process.exit(sub.status === 200 ? 0 : 1);
