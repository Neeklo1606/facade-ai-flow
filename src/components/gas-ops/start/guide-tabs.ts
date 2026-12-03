/**
 * Вкладки инструкции (ADR-044, F2, п. 3; ADR-096): «Показ клиенту», семь ролей демо и
 * «Как считается». Вкладка живёт в адресе: «Назад» браузера возвращает прежнюю.
 *
 * Что видно: маршрут показа только там, где есть показ (демо). Снабжение, ПТО и прораб
 * в рабочем контуре и в личном контуре заказчика под флагом газового контура скрыты:
 * интерфейс не обещает модулей, которых у заказчика нет (правило 4)
 */
import type { Role } from "@/api/gas-ops";
import { FROZEN_ROLES } from "@/lib/gas-ops/gas-only";
import { GUIDE_CALC_LABEL, GUIDE_SECTIONS, type GuideTab } from "@/lib/gas-ops/guide-steps";

export type { GuideTab };

export const GUIDE_TABS: readonly { key: GuideTab; label: string }[] = [
  ...GUIDE_SECTIONS.map((section) => ({ key: section.tab, label: section.label })),
  { key: "calc", label: GUIDE_CALC_LABEL },
];

export interface GuideScope {
  /** Показ демонстрации есть в сборке (демо, не рабочий контур) */
  show: boolean;
  /** Снабжение, ПТО и прораб: в публичном демо открываются на сессию, как плитки /demo */
  frozenRoles: boolean;
}

export function guideTabsFor(scope: GuideScope): readonly { key: GuideTab; label: string }[] {
  return GUIDE_TABS.filter(
    (tab) =>
      (tab.key !== "show" || scope.show) &&
      (scope.frozenRoles || !FROZEN_ROLES.includes(tab.key as Role)),
  );
}

/** Вкладка без выбора в адресе: своя роль, если её вкладка есть, иначе первая */
export function defaultGuideTab(role: Role, tabs: readonly { key: GuideTab }[]): GuideTab {
  return tabs.some((tab) => tab.key === role) ? role : (tabs[0]?.key ?? "calc");
}
