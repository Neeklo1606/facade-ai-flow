import { createFileRoute } from "@tanstack/react-router";
import { maxLinkRequest } from "@/api/gas-max-link";

/**
 * Привязка MAX к сотруднику с сайта (обратная связь 02.12): статус и одноразовая ссылка
 * на бота. Себе — любой вошедший, другому — администратор; права проверяет сервер
 */
export const Route = createFileRoute("/api/gas/max-link")({
  server: {
    handlers: {
      GET: async ({ request }) => maxLinkRequest(request),
      POST: async ({ request }) => maxLinkRequest(request),
    },
  },
});
