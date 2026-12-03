import { completePageHead } from "@/lib/page-head";
import { EstimateFlowButton } from "@/components/gas-ops/estimates/EstimateFlow";
import { DirectoryTabs } from "@/components/gas-ops/directory/DirectoryTabs";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FiltersButton, SearchBar } from "@/components/ui/kit/controls";
import { DataTable, MetricCard, type TableColumn } from "@/components/ui/kit/data";
import { ListRow } from "@/components/ui/kit/list";
import { FiltersSheet, Sheet, SidePanel } from "@/components/ui/kit/sheet";
import { Chip } from "@/components/ui/kit/status";
import { EmptyBlock } from "@/components/ui/kit/states";
import { FlagList, SourceMark } from "@/components/gas-ops/marks";
import { useIsDesktop, useIsWide } from "@/components/gas-ops/review/use-layout";
import { fmtShortDay } from "@/components/gas-ops/review/rules";
import { fmtHours, fmtRate, fmtRub, useGasObjects, type ObjectCard } from "@/api/gas-ops";
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useIsClientContour } from "@/lib/gas-ops/contour";
import { ScheduleImport } from "@/components/gas-ops/schedule/ScheduleImport";
import { AddObject } from "@/components/gas-ops/directory/AddObject";
import { useGasActor, useGasPeriodLabel } from "@/api/gas-ops";
import {
  SCHEDULE_TEMPLATE,
  downloadTemplate,
  normText,
  useGasNorm,
  useGasSchedule,
} from "@/api/gas-estimates";
import { DEMO_OBJECT_STATUS } from "@/api/gas-demo-workflow";
import { AssignBrigade } from "@/components/gas-ops/workspace/AssignBrigade";
import { EditDemoObject } from "@/components/gas-ops/workspace/EditDemoObject";
import { ObjectSections } from "@/components/gas-ops/workspace/ObjectSections";
import { toast } from "@/lib/toast";

/**
 * Реестр объектов (ТЗ, п. 8; вид ADR-045, 5.9). Адрес не единственный ключ: у объекта есть
 * номер. Наличие стоимости видно сразу: «14 700 ₽» или «нет сметы» янтарным, по объектам
 * без неё доходность не считается. Список приходит из недельного графика заказчика
 * (демо: формирование графика вне договора).
 */
export const Route = createFileRoute("/gas/objects")({
  head: () =>
    completePageHead(
      { meta: [{ title: "Объекты · Учёт выработки бригад" }] },
      "Объекты · Учёт выработки бригад",
      "Реестр объектов: адрес, вид работ, бригады, стоимость и записи времени.",
    ),
  component: ObjectsPage,
});

type EstimateFilter = "all" | "with" | "without";

function costText(card: ObjectCard): { text: string; missing: boolean } {
  if (card.estimate?.status === "confirmed")
    return { text: fmtRub(card.estimate.amountRub), missing: false };
  if (card.estimate?.status === "manual-pending")
    return { text: "ждёт подтверждения", missing: true };
  return { text: "нет сметы", missing: true };
}

/** Смета объекта (4.7): есть подтверждённая, ручная стоимость или нет */
function estimateKind(card: ObjectCard): "есть" | "ручная" | "нет" {
  if (card.estimate?.origin === "manual") return "ручная";
  return card.estimate?.status === "confirmed" ? "есть" : "нет";
}

/** Статус объекта за неделю по записям */
function statusOf(card: ObjectCard): string {
  if (card.object.demoStatus) return DEMO_OBJECT_STATUS[card.object.demoStatus];
  if (card.entries.length === 0) return "нет записей";
  if (card.entries.some((e) => e.status === "pending" || e.status === "clarify"))
    return "на проверке";
  return "принято";
}

function ObjectsPage() {
  const actor = useGasActor();
  const { schedule } = useGasSchedule();
  const period = useGasPeriodLabel();
  const clientContour = useIsClientContour();
  const cards = useGasObjects();
  const desktop = useIsDesktop();
  // С 768 деталь панелью справа, таблица с 1024 (ADR-045, V7)
  const wide = useIsWide();
  const [search, setSearch] = useState("");
  const [brigade, setBrigade] = useState("all");
  const [workType, setWorkType] = useState("all");
  const [estimate, setEstimate] = useState<EstimateFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const brigades = useMemo(
    () => [...new Map(cards.flatMap((c) => c.brigades).map((b) => [b.id, b])).values()],
    [cards],
  );
  const workTypes = useMemo(
    () => [...new Set(cards.map((c) => c.object.workType).filter((w): w is string => !!w))],
    [cards],
  );

  const rows = useMemo(() => {
    const text = search.trim().toLowerCase();
    return cards
      .filter((c) => (brigade === "all" ? true : c.brigades.some((b) => b.id === brigade)))
      .filter((c) => (workType === "all" ? true : c.object.workType === workType))
      .filter((c) =>
        estimate === "all"
          ? true
          : estimate === "with"
            ? c.estimate?.status === "confirmed"
            : c.estimate?.status !== "confirmed",
      )
      .filter((c) =>
        text
          ? c.object.label.toLowerCase().includes(text) ||
            c.object.code.toLowerCase().includes(text)
          : true,
      );
  }, [cards, search, brigade, workType, estimate]);

  const active =
    Number(brigade !== "all") + Number(workType !== "all") + Number(estimate !== "all");
  const resetFilters = () => {
    setBrigade("all");
    setWorkType("all");
    setEstimate("all");
  };
  const chips = [
    brigade !== "all"
      ? {
          key: "b",
          label: brigades.find((b) => b.id === brigade)?.name ?? brigade,
          clear: () => setBrigade("all"),
        }
      : null,
    workType !== "all" ? { key: "w", label: workType, clear: () => setWorkType("all") } : null,
    estimate !== "all"
      ? {
          key: "e",
          label: estimate === "with" ? "Есть смета" : "Нет сметы",
          clear: () => setEstimate("all"),
        }
      : null,
  ].filter((c): c is { key: string; label: string; clear: () => void } => !!c);

  const columns: TableColumn<ObjectCard>[] = [
    { key: "code", title: "Номер", cell: (c) => c.object.code },
    {
      key: "label",
      title: "Адрес",
      cell: (c) => (
        <span className="block max-w-[300px] truncate" title={c.object.label}>
          {c.object.label}
        </span>
      ),
    },
    {
      key: "brigades",
      title: "Бригады",
      // Длинный список бригад раздвигал таблицу, и «Даты графика» уходили за край на 1440
      cell: (c) => {
        const names = c.brigades.map((b) => b.name).join(", ");
        return names ? (
          <span className="block max-w-[200px] truncate" title={names}>
            {names}
          </span>
        ) : (
          "–"
        );
      },
    },
    {
      key: "estimate",
      title: "Смета",
      cell: (c) => {
        const kind = estimateKind(c);
        return <span className={kind === "нет" ? "text-warn" : undefined}>{kind}</span>;
      },
    },
    {
      key: "cost",
      title: "Стоимость работ",
      numeric: true,
      cell: (c) => {
        const cost = costText(c);
        return <span className={cost.missing ? "text-warn" : undefined}>{cost.text}</span>;
      },
    },
    { key: "status", title: "Статус", cell: (c) => statusOf(c) },
    {
      key: "dates",
      title: "Даты графика",
      cell: (c) => {
        const days = scheduleDays(c);
        return days === null ? (
          <span className="text-text-3">графика нет</span>
        ) : days.length ? (
          days.map((d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`).join(", ")
        ) : (
          <span className="text-text-3">не в графике</span>
        );
      },
    },
  ];

  // Даты объекта в недельном графике: по номеру объекта или адресу; графика нет — null
  const scheduleDays = (card: ObjectCard): string[] | null =>
    schedule
      ? [
          ...new Set(
            schedule.rows
              .filter((r) => r.code === card.object.code || r.objectLabel === card.object.label)
              .map((r) => r.day),
          ),
        ].sort()
      : null;

  const current = cards.find((card) => card.object.id === open) ?? null;
  const option = (on: boolean, label: string, pick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={on}
      onClick={pick}
      className={cn(
        "inline-flex min-h-11 items-center rounded-full border px-3 text-body focus-ring",
        on ? "border-orange-strong bg-orange-dim text-text" : "border-line-2 text-text-2",
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-block">
      <DirectoryTabs />
      <p className="text-meta text-text-3">
        Объекты и назначения на неделю {period}
        {/* Граница договора заказчика называется только в его личном контуре (L3) */}
        {schedule
          ? ` · график из файла, строк ${schedule.rows.length}`
          : clientContour
            ? " · демо: формирование графика вне договора"
            : " · график недели: демо"}
      </p>
      {actor.role === "manager" || actor.role === "admin" ? (
        <div className="flex flex-wrap gap-2">
          <EstimateFlowButton />
          <ScheduleImport />
          <AddObject />
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <SearchBar
          className="min-w-0 flex-1"
          label="Поиск объекта"
          placeholder="Адрес или номер объекта"
          value={search}
          onChange={setSearch}
        />
        <FiltersButton active={active} onClick={() => setFiltersOpen(true)} />
      </div>
      {chips.length ? (
        <ul className="flex flex-wrap gap-1" aria-label="Активные фильтры">
          {chips.map((chip) => (
            <li key={chip.key}>
              <Chip tone="neutral" onRemove={chip.clear}>
                {chip.label}
              </Chip>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-meta text-text-2 tnum">
        {rows.length} {plural(rows.length, "объект", "объекта", "объектов")} из {cards.length}
      </p>

      {cards.length === 0 ? (
        <EmptyBlock
          icon={SearchX}
          title="Объектов пока нет"
          text="Добавьте объект вручную или загрузите недельный график из Excel"
          action={
            <span className="flex flex-wrap justify-center gap-2">
              <ScheduleImport label="Загрузить график из Excel" variant="primary" />
              <Button
                variant="outline"
                onClick={async () => {
                  const done = await downloadTemplate(SCHEDULE_TEMPLATE, "Шаблон_графика.xlsx");
                  if (!done.ok) toast.error(done.message);
                }}
              >
                Скачать шаблон
              </Button>
            </span>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyBlock
          icon={SearchX}
          title={search ? `Ничего не найдено по «${search}»` : "Ничего не найдено"}
          text="Проверьте адрес или номер объекта"
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSearch("");
                resetFilters();
              }}
            >
              Сбросить поиск
            </Button>
          }
        />
      ) : desktop ? (
        <DataTable
          label="Объекты"
          rows={rows}
          columns={columns}
          rowKey={(c) => c.object.id}
          activeKey={open}
          onRowClick={(c) => setOpen(c.object.id)}
        />
      ) : (
        <ul className="surface-1 overflow-hidden [&>li+li]:border-t [&>li+li]:border-line">
          {rows.map((card) => {
            const cost = costText(card);
            return (
              <li key={card.object.id}>
                <ListRow
                  title={card.object.label}
                  meta={[card.object.workType ?? "вид работ не указан", card.brigades[0]?.name]
                    .filter(Boolean)
                    .join(" · ")}
                  value={
                    <span className={cost.missing ? "font-normal text-warn" : undefined}>
                      {cost.text}
                    </span>
                  }
                  valueMeta={card.object.code}
                  onClick={() => setOpen(card.object.id)}
                />
              </li>
            );
          })}
        </ul>
      )}

      {current ? <Detail desktop={wide} card={current} onClose={() => setOpen(null)} /> : null}

      <FiltersSheet
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        count={rows.length}
        noun={["объект", "объекта", "объектов"]}
        onReset={resetFilters}
      >
        <section>
          <h3 className="text-meta-strong text-text-2">Смета</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {option(estimate === "all", "Все", () => setEstimate("all"))}
            {option(estimate === "with", "Есть смета", () => setEstimate("with"))}
            {option(estimate === "without", "Нет сметы", () => setEstimate("without"))}
          </div>
        </section>
        <section>
          <h3 className="text-meta-strong text-text-2">Бригада</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {option(brigade === "all", "Все", () => setBrigade("all"))}
            {brigades.map((b) => option(brigade === b.id, b.name, () => setBrigade(b.id)))}
          </div>
        </section>
        <section>
          <h3 className="text-meta-strong text-text-2">Вид работ</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {option(workType === "all", "Все", () => setWorkType("all"))}
            {workTypes.map((w) => option(workType === w, w, () => setWorkType(w)))}
          </div>
        </section>
      </FiltersSheet>
    </div>
  );
}

/** Карточка объекта: шторка на телефоне, панель справа на компьютере (4.13) */
function Detail({
  desktop,
  card,
  onClose,
}: {
  desktop: boolean;
  card: ObjectCard;
  onClose: () => void;
}) {
  const cost = costText(card);
  const norm = normText(useGasNorm(card.object.id));
  const body: ReactNode = (
    <div className="flex flex-col gap-section">
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/gas/objects/$id" params={{ id: card.object.id }}>
            Страница объекта
          </Link>
        </Button>
        <AssignBrigade key={card.object.id} objectId={card.object.id} />
        <EditDemoObject objectId={card.object.id} />
      </div>
      <ObjectSections objectId={card.object.id} />
      <div className="grid grid-cols-2 gap-block">
        <MetricCard label="Подтверждено" value={fmtRub(card.totals.amountRub)} />
        <MetricCard label="Часы" value={fmtHours(card.totals.hours)} />
        <MetricCard label="Доходность" value={fmtRate(card.totals.revenuePerHour)} />
        <MetricCard label="Дней в работе" value={String(card.days.length)} />
      </div>
      <section>
        <h3 className="text-meta-strong text-text-2">Стоимость работ</h3>
        <p className={cn("mt-1 text-body", cost.missing && "text-warn")}>
          {card.estimate?.status === "confirmed"
            ? `${fmtRub(card.estimate.amountRub)}, версия ${card.estimate.version}`
            : cost.text}
        </p>
        {/* Норма сметы против факта бригад (ADR-053, 3): только при подтверждённой смете */}
        <p className="mt-1 text-meta text-text-2 tnum" data-testid="object-norm">
          {norm ?? "Нормы нет: смета объекта не подтверждена"}
        </p>
        {card.estimate?.note ? (
          <p className="mt-1 text-meta text-text-3">{card.estimate.note}</p>
        ) : null}
        {card.days.length > 1 ? (
          <p className="mt-2 text-meta text-text-2">
            Требует согласования: по объекту работали несколько дней. Стоимость делится между
            записями по минутам (ADR-053); правило распределения согласует заказчик.
          </p>
        ) : null}
      </section>
      <section>
        <h3 className="text-meta-strong text-text-2">Записи времени</h3>
        <ul className="mt-1 divide-y divide-line">
          {card.entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-body tnum">
                  {entry.number} · {fmtShortDay(entry.day)}
                </span>
                <span className="block text-meta text-text-3 tnum">
                  {entry.minutes} мин · <SourceMark source={entry.source} />
                </span>
              </span>
              <span className="shrink-0 text-body-strong tnum">
                {entry.amountRub === null ? "нет суммы" : fmtRub(entry.amountRub)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
  const eyebrow = `${card.object.code} · ${card.object.workType ?? "вид работ не указан"}`;
  return desktop ? (
    <SidePanel
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      eyebrow={eyebrow}
      title={card.object.label}
    >
      {body}
    </SidePanel>
  ) : (
    <Sheet
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      id="object"
      size="full"
      eyebrow={eyebrow}
      title={card.object.label}
    >
      {body}
    </Sheet>
  );
}
