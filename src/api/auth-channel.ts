import { serverEnv } from "@/lib/runtime-env";

/**
 * Канал доставки кода и ссылки (ADR-021, п. 3). Порт с двумя реализациями: настоящая отправка
 * и заглушка. Выбор — переменной `AUTH_CHANNEL`. Заглушка не притворяется отправкой: она пишет
 * код в журнал сервера и возвращает его экрану входа, а экран говорит об этом прямо.
 */
export interface AuthChannel {
  kind: "log" | "sms" | "email" | "max";
  /**
   * Код подтверждения. Возвращает код, если канал — заглушка. `employeeId` — сотрудник
   * с этим телефоном: канал MAX ищет по нему привязанный аккаунт
   */
  sendCode(phone: string, code: string, employeeId: string): Promise<{ shown: string | null }>;
  /** Одноразовая ссылка на почту. Возвращает ссылку, если канал — заглушка */
  sendLink(email: string, url: string): Promise<{ shown: string | null }>;
}

const logChannel: AuthChannel = {
  kind: "log",
  async sendCode(phone, code) {
    console.info(`[вход] код для ${phone}: ${code}`);
    return { shown: code };
  },
  async sendLink(email, url) {
    console.info(`[вход] ссылка для ${email}: ${url}`);
    return { shown: url };
  },
};

/**
 * Настоящих отправителей ещё нет: ключа у нас нет, и выдумывать протокол чужого сервиса
 * до его выбора незачем. Место для них — здесь, и `AUTH_CHANNEL` уже умеет их называть.
 *
 * `null` — канал не задан. Раньше на этом месте стояла заглушка по умолчанию, и рабочая
 * установка без `AUTH_CHANNEL` открывала вход любому, кто знает чужой телефон: заглушка
 * показывает код на экране. Молчаливая настройка по умолчанию не должна быть открытой дверью,
 * поэтому теперь заглушку включают явно, а без канала код не выдаётся никому.
 */
/**
 * Код в бот MAX (02.12.2026): сообщение уходит в аккаунт MAX, который сотрудник сам привязал
 * («Ещё» → «Бот MAX»). Код не показывается на экране и не пишется в журнал. Не привязан —
 * ничего не уходит, а экран отвечает так же, как при отправке: по ответу нельзя узнать,
 * есть ли такой телефон и подключён ли MAX. Вход без MAX — по ссылке от администратора.
 */
export const maxAuthChannel: AuthChannel = {
  kind: "max",
  async sendCode(_phone, code, employeeId) {
    const [{ gasServerDriver, appTimeZone }, { createMessengerDb }, { createMaxMessenger }] =
      await Promise.all([
        import("./gas-server-store"),
        import("@/adapters/gas-ops/messenger-db"),
        import("@/adapters/gas-ops/max/channel"),
      ]);
    const db = await gasServerDriver();
    if (!db) return { shown: null };
    const state = createMessengerDb(db, { timeZone: appTimeZone() });
    const messenger = createMaxMessenger({
      env: process.env,
      channelUserOf: async (userId) =>
        (await state.links()).find(
          (l) => l.userId === userId && l.maxUserId !== null && !l.maxUserId.startsWith("tg:"),
        )?.maxUserId ?? null,
    });
    await messenger
      .send({
        key: `login|${employeeId}|${Date.now()}`,
        toUserId: employeeId,
        text: `Код входа в учёт времени: ${code}. Действует 5 минут. Никому его не сообщайте. Если вы не входили, просто не отвечайте.`,
        buttons: [],
      })
      .catch(() => undefined);
    return { shown: null };
  },
  async sendLink() {
    // Почты у бота нет: ссылку приглашения администратор передаёт сам
    return { shown: null };
  },
};

export function authChannel(): AuthChannel | null {
  const kind = serverEnv("AUTH_CHANNEL")?.trim();
  if (!kind) return null;
  if (kind === "log") return logChannel;
  if (kind === "max") {
    if (!serverEnv("MAX_BOT_TOKEN")?.trim()) {
      throw new Error("AUTH_CHANNEL=max: задайте MAX_BOT_TOKEN, иначе коду некуда уходить");
    }
    return maxAuthChannel;
  }
  throw new Error(
    `AUTH_CHANNEL=${kind}: настоящий канал отправки ещё не подключён. Порядок — docs/RUNBOOK.md`,
  );
}

/** Показывать ли код на экране входа: только заглушка, и об этом там же написано */
export const channelIsStub = () => authChannel()?.kind === "log";
