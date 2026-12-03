/**
 * Ключи и подписи вкладок инструкции (ADR-096) отдельно от текстов шагов: маршрут
 * `/gas/guide` проверяет вкладку в адресе в стартовом чанке, а тексты и снимки грузятся
 * только с экраном инструкции
 */
import type { Role } from "@/domain/gas-ops/model";

export type GuideTab = "show" | Role | "calc";

export const GUIDE_TAB_LABEL: Record<GuideTab, string> = {
  show: "Показ клиенту",
  foreman: "Бригадир",
  manager: "Менеджер",
  director: "Руководитель",
  admin: "Администратор",
  prorab: "Прораб",
  supply: "Снабженец",
  pto: "ПТО",
  calc: "Как считается",
};

export const GUIDE_TAB_KEYS = Object.keys(GUIDE_TAB_LABEL) as GuideTab[];

export function isGuideTab(value: unknown): value is GuideTab {
  return typeof value === "string" && (GUIDE_TAB_KEYS as string[]).includes(value);
}
