import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { authChannel } from "./auth-channel";
import {
  authAvailable,
  closeEmployeeSessions,
  closeSession,
  createCode,
  createInvite,
  invitesByEmployee,
  lastSeenByEmployee,
  normalizePhone,
  openSession,
  useCode,
  useInvite,
} from "./auth-store";
import { clearSessionCookie, currentSessionId, grantAuthSession } from "./session";
import { requestSession, serverRepositories } from "./server-repositories";
import { can as canRole } from "@/domain/access";

/**
 * Вход сотрудника (ADR-021). Экран входа знает об учётных записях ровно столько, сколько знает
 * посторонний: ответ на известный и неизвестный телефон одинаковый. Иначе форма входа
 * превращается в способ узнать, кто работает в компании.
 */

const phoneInput = z.object({ phone: z.string().min(6).max(32) });
const codeInput = phoneInput.extend({ code: z.string().min(4).max(8) });

async function employeeByPhone(phone: string) {
  const employees = await serverRepositories().directory.employees();
  return employees.find((item) => normalizePhone(item.phone) === phone && item.status === "active");
}

/** Запросить код. Отвечает одинаково, есть такой сотрудник или нет */
export const requestCodeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => phoneInput.parse(input))
  .handler(async ({ data }) => {
    if (!authAvailable()) return { ok: false as const, reason: "no-database" as const };
    // Канал проверяем до всего остального: без него код не создаём и не выдаём
    const channel = authChannel();
    if (!channel) return { ok: false as const, reason: "no-channel" as const };
    const phone = normalizePhone(data.phone);
    const employee = await employeeByPhone(phone);
    if (!employee) return { ok: true as const, shown: null };
    const created = await createCode(phone);
    if ("refusal" in created) return { ok: false as const, reason: created.refusal };
    const sent = await channel.sendCode(phone, created.code, employee.id);
    // Заглушка возвращает код: экран покажет его и скажет, что SMS не подключены
    return { ok: true as const, shown: channel.kind === "log" ? sent.shown : null };
  });

/** Проверить код и открыть сессию */
export const verifyCodeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => codeInput.parse(input))
  .handler(async ({ data }) => {
    if (!authAvailable()) return { ok: false as const, reason: "no-database" as const };
    const phone = normalizePhone(data.phone);
    const employee = await employeeByPhone(phone);
    const result = await useCode(phone, data.code.trim());
    if (result !== "ok" || !employee) {
      return { ok: false as const, reason: result === "ok" ? "wrong" : result };
    }
    const sessionId = await openSession(
      employee.id,
      getRequest().headers.get("user-agent") ?? null,
    );
    await grantAuthSession(sessionId);
    return { ok: true as const };
  });

/** Войти по одноразовой ссылке приглашения */
export const acceptInviteFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ token: z.string().min(8).max(64) }).parse(input))
  .handler(async ({ data }) => {
    if (!authAvailable()) return { ok: false as const, reason: "no-database" as const };
    const employeeId = await useInvite(data.token);
    if (!employeeId) return { ok: false as const, reason: "expired" as const };
    const sessionId = await openSession(employeeId, getRequest().headers.get("user-agent") ?? null);
    await grantAuthSession(sessionId);
    return { ok: true as const };
  });

/** Выход: сессия гаснет на сервере, кука снимается */
export const signOutFn = createServerFn({ method: "POST" }).handler(async () => {
  const sessionId = await currentSessionId();
  if (sessionId && authAvailable()) await closeSession(sessionId);
  clearSessionCookie();
  return { ok: true as const };
});

/** Нужен ли вход: экран входа спрашивает это до того, как показать форму */
export const authStateFn = createServerFn({ method: "GET" }).handler(async () => ({
  required: authAvailable(),
  channel: authAvailable() ? (authChannel()?.kind ?? "none") : null,
}));

/* ---------- Приглашения и доступ сотрудников (ADR-021, п. 8) ---------- */

/**
 * Пригласить сотрудника: одноразовая ссылка на 72 часа. Живое приглашение на человека одно —
 * новое гасит прежнее, иначе по старой ссылке войдёт тот, у кого она осталась.
 */
export const inviteEmployeeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ employeeId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    if (!authAvailable()) return { ok: false as const, reason: "no-database" as const };
    const session = await requestSession();
    // Приглашать может тот, кому открыта запись в «Правах доступа» — проверка та же, что у порта
    if (!session || !canRole(session.role, "access", "write")) {
      return { ok: false as const, reason: "forbidden" as const };
    }
    const employees = await serverRepositories().directory.employees();
    const employee = employees.find((item) => item.id === data.employeeId);
    if (!employee) return { ok: false as const, reason: "unknown" as const };
    const token = await createInvite({
      employeeId: employee.id,
      createdBy: session.actorId,
      phone: employee.phone,
      email: employee.email,
    });
    const origin = new URL(getRequest().url).origin;
    const url = `${origin}/login?invite=${token}`;
    const channel = authChannel();
    if (channel && employee.email) await channel.sendLink(employee.email, url);
    /*
     * Ссылку показываем руководителю, когда отправлять её нечем: приглашение — единственный
     * путь внутрь без канала, и передать его из рук в руки лучше, чем не пустить человека.
     * Настоящая отправка ссылку на экране не показывает.
     */
    // MAX ссылки не доставляет: её, как и без канала, передаёт руководитель
    return {
      ok: true as const,
      url: !channel || channel.kind === "log" || channel.kind === "max" ? url : null,
    };
  });

/** Выключить доступ: сотрудник помечается неактивным, его сессии гаснут */
export const revokeEmployeeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ employeeId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    if (!authAvailable()) return { ok: false as const, reason: "no-database" as const };
    const session = await requestSession();
    if (!session || !canRole(session.role, "access", "write")) {
      return { ok: false as const, reason: "forbidden" as const };
    }
    await closeEmployeeSessions(data.employeeId);
    return { ok: true as const };
  });

/** Состояние доступа сотрудников для экрана пользователей */
export const accessStateFn = createServerFn({ method: "GET" }).handler(async () => {
  if (!authAvailable()) return { enabled: false as const, invites: [], lastSeen: [] };
  // Кто когда входил и кого пригласили — сведения раздела «Права доступа»: без права чтения
  // раздела ответ пустой, как для любого постороннего (ADR-012, проверка на сервере)
  const session = await requestSession();
  if (!session || !canRole(session.role, "access", "read")) {
    return { enabled: true as const, invites: [], lastSeen: [] };
  }
  const [invites, lastSeen] = await Promise.all([invitesByEmployee(), lastSeenByEmployee()]);
  return {
    enabled: true as const,
    invites: invites.map((row) => ({
      employeeId: row.employee_id,
      expiresAt: row.expires_at,
      acceptedAt: row.accepted_at,
    })),
    lastSeen: lastSeen.map((row) => ({ employeeId: row.employee_id, at: row.last_seen_at })),
  };
});
