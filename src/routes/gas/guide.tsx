import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { GuideScreen } from "@/components/gas-ops/start/GuideScreen";
import { isGuideTab, type GuideTab } from "@/lib/gas-ops/guide-tab-keys";
import { gasTitle } from "@/lib/gas-ops/brand";
import { completePageHead } from "@/lib/page-head";

/**
 * Инструкция по ролям (ADR-044, F2, п. 3; ADR-096). Вкладка в адресе: ссылка «Система
 * считает» ведёт на расчёт, смена вкладки кладёт шаг в историю, и «Назад» возвращает прежнюю
 */
export const Route = createFileRoute("/gas/guide")({
  validateSearch: (search: Record<string, unknown>): { tab?: GuideTab } =>
    isGuideTab(search["tab"]) ? { tab: search["tab"] } : {},
  head: () =>
    completePageHead(
      { meta: [{ title: gasTitle("Инструкция") }] },
      gasTitle("Инструкция"),
      "Инструкция по ролям со снимками экранов и маршрут показа заказчику от бота MAX до Excel.",
    ),
  component: GuidePage,
});

function GuidePage() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: "/gas/guide" });
  return (
    <GuideScreen
      tab={tab}
      onTab={(next) => void navigate({ search: { tab: next }, resetScroll: false })}
    />
  );
}
