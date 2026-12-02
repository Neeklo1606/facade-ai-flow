import type { Lead, LeadSendResult, LeadSink } from "@/ports/leads";
import { LEAD_TASK_LABEL } from "@/lib/site/lead-fields";

/**
 * Адаптеры заявок (ADR-051). Ключи только в окружении хостинга. Ответ внешнего сервиса
 * и текст ошибки наружу не уходят: в журнал пишет маршрут, и без персональных данных.
 */
export const LEAD_TIMEOUT_MS = 8000;

type Fetch = typeof fetch;

async function post(fetcher: Fetch, url: string, body: unknown): Promise<LeadSendResult> {
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(LEAD_TIMEOUT_MS),
    });
    return response.ok ? { ok: true } : { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

const SOURCE_LABEL: Record<Lead["source"], string> = {
  landing: "лендинг",
  "task-time": "страница учёта времени",
  "task-supply": "страница снабжения",
  "task-docs": "страница документов",
  razbor: "экспресс-разбор",
  "demo-final": "финал демо",
  case: "кейс",
  audience: "страница «Для кого»",
  how: "страница «Как работает»",
  article: "статья",
};

/** Текст сообщения владельцу в Telegram: без разметки, чтобы имя не сломало формат */
export function leadTelegramText(lead: Lead): string {
  return [
    "Заявка с сайта ГАЙКИ",
    `Имя: ${lead.name}`,
    `Компания: ${lead.company || "не указана"}`,
    `Телефон: ${lead.phone}`,
    `Бригад: ${lead.crews}`,
    lead.task ? `Задача: ${LEAD_TASK_LABEL[lead.task]}` : null,
    `Источник: ${SOURCE_LABEL[lead.source]}`,
    lead.src ? `Партнёр: ${lead.src}` : null,
    lead.page ? `Страница: ${lead.page}` : null,
    `Время: ${lead.at}`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

export function telegramLeadSink(token: string, chatId: string, fetcher: Fetch = fetch): LeadSink {
  return {
    kind: "telegram",
    send: (lead) =>
      post(fetcher, `https://api.telegram.org/bot${token}/sendMessage`, {
        chat_id: chatId,
        text: leadTelegramText(lead),
        disable_web_page_preview: true,
      }),
  };
}

/**
 * Заявка в MAX владельцу (02.12.2026): тот же бот, что у учёта времени, сообщение на
 * `LEADS_MAX_USER_ID`. Канал российский: заявка не уходит за рубеж (задача GAIKA-LG-05).
 * Токен только в заголовке, адрес API как у бота (`MAX_API_URL`, по умолчанию platform-api)
 */
export function maxLeadSink(
  token: string,
  userId: string,
  api = "https://platform-api.max.ru",
  fetcher: Fetch = fetch,
): LeadSink {
  return {
    kind: "max",
    send: async (lead) => {
      try {
        const response = await fetcher(
          `${api.replace(/\/+$/, "")}/messages?user_id=${encodeURIComponent(userId)}`,
          {
            method: "POST",
            headers: { Authorization: token, "content-type": "application/json" },
            body: JSON.stringify({ text: leadTelegramText(lead) }),
            signal: AbortSignal.timeout(LEAD_TIMEOUT_MS),
          },
        );
        return response.ok ? { ok: true } : { ok: false, reason: "failed" };
      } catch {
        return { ok: false, reason: "failed" };
      }
    },
  };
}

export function webhookLeadSink(url: string, fetcher: Fetch = fetch): LeadSink {
  return { kind: "webhook", send: (lead) => post(fetcher, url, lead) };
}

export const noneLeadSink: LeadSink = {
  kind: "none",
  send: async () => ({ ok: false, reason: "not-configured" }),
};

/** Выбор по окружению: Telegram, если есть токен и чат, иначе вебхук, иначе ничего */
export function leadSinkFromEnv(read: (name: string) => string | undefined): LeadSink {
  const maxToken = read("MAX_BOT_TOKEN");
  const maxUser = read("LEADS_MAX_USER_ID");
  if (maxToken && maxUser) {
    return maxLeadSink(maxToken, maxUser, read("MAX_API_URL") || undefined);
  }
  const token = read("LEADS_TELEGRAM_BOT_TOKEN");
  const chat = read("LEADS_TELEGRAM_CHAT_ID");
  if (token && chat) return telegramLeadSink(token, chat);
  const webhook = read("LEADS_WEBHOOK_URL");
  if (webhook && /^https?:\/\//.test(webhook)) return webhookLeadSink(webhook);
  return noneLeadSink;
}
