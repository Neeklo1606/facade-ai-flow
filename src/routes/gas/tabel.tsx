import { completePageHead } from "@/lib/page-head";
import { track } from "@/lib/site/analytics";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  Columns3,
  List,
  Maximize2,
  Minimize2,
  Rows3,
  SlidersHorizontal,
  Table2,
  TriangleAlert,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchBar } from "@/components/ui/kit/controls";
import {
  ActiveChip,
  FilterChip,
  FilterGroup,
  FilterPanel,
  FilterRow,
  ToggleChip,
} from "@/components/gas-ops/filters/FilterChip";
import { ExportMenu } from "@/components/gas-ops/tabel/ExportMenu";
import { EstimatesButton, tabelObjectIds } from "@/components/gas-ops/tabel/EstimatesPanel";
import { AwaitingTime } from "@/components/gas-ops/tabel/AwaitingTime";
import { EmptyBlock } from "@/components/ui/kit/states";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Grid,
  type GridCell,
  type GridColumn,
  type GridRow,
} from "@/components/gas-ops/tabel/Grid";
import { CellDialog } from "@/components/gas-ops/tabel/CellDialog";
import { AdaptiveSheet } from "@/components/gas-ops/AdaptiveSheet";
import { ReconcileBlock } from "@/components/gas-ops/report/ReconcileBlock";
import { NormVsFactBlock } from "@/components/gas-ops/report/FinalCheckBlock";
import {
  METRIC_LABEL,
  METRIC_SHORT,
  fmtHours,
  fmtRub,
  metricOrder,
  metricValue,
  peopleTotals,
  pushWeekSheet,
  sheetStatus,
  sheetSync,
  useGasActor,
  useGasDirectory,
  useGasTabel,
  useGasTabelWeek,
  useGasWeek,
  useGasAwaitingTime,
  useWeekExport,
  visibleTabelRows,
  type Metric,
  type TabelCell,
  type TabelRow,
} from "@/api/gas-ops";
import { normText, useGasWorkCost } from "@/api/gas-estimates";
import { useMediaQuery } from "@/hooks/use-media-query";
import { gasTitle } from "@/lib/gas-ops/brand";
import { useIsClientContour } from "@/lib/gas-ops/contour";
import { setMetricOrder, useMetricOrder } from "@/lib/gas-ops/report-view";
import { recordShow } from "@/lib/gas-ops/show";
import { plural } from "@/lib/format";
import { searchText, useSearchPatch } from "@/lib/gas-ops/url-state";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/**
 * «Табель» (ADR-061, 11; раздел 4.5): рабочая сетка недели на всю высоту окна. Над сеткой
 * только панель инструментов. Цвет ячеек вместо переключателя «Подтверждённые /
 * Предварительный», выделение и копирование как в Google Таблицах, исходные записи и правка
 * через окно ячейки. Телефон: список «бригада → объект → день» и «Открыть как таблицу».
 * Таблица на телефоне как мобильные Google Таблицы: панель одной строкой, узкий закреплённый
 * столбец объектов, сетка до нижнего меню, итог выделенного под ней, настройки в шторке.
 */
interface TabelSearch {
  /** Запись из сценария: её ячейка выделяется */
  highlight?: string | undefined;
  tour?: string | undefined;
  /** Поиск при открытии: «Табель объекта» со страницы объекта (ADR-080) */
  q?: string | undefined;
  /** Вид, группа, бригада и «только непроверенные» в адресе (ADR-096) */
  view?: "people" | undefined;
  group?: string | undefined;
  brigade?: string | undefined;
  draft?: true | undefined;
  /** Понедельник прошлой недели (ADR-099); нет — текущая неделя */
  week?: string | undefined;
  /** «Кратко»: в дне один показатель (ADR-104); нет — «Подробно» */
  detail?: "brief" | undefined;
}

export const Route = createFileRoute("/gas/tabel")({
  validateSearch: (search: Record<string, unknown>): TabelSearch => ({
    highlight:
      typeof search["highlight"] === "string" && search["highlight"]
        ? search["highlight"]
        : undefined,
    tour: typeof search["tour"] === "string" ? search["tour"] : undefined,
    q: searchText(search["q"]),
    view: search["view"] === "people" ? "people" : undefined,
    group: searchText(search["group"]),
    brigade: searchText(search["brigade"]),
    draft: search["draft"] === true || search["draft"] === "true" ? true : undefined,
    week: searchText(search["week"]),
    detail: search["detail"] === "brief" ? "brief" : undefined,
  }),
  head: () =>
    completePageHead(
      { meta: [{ title: gasTitle("Табель") }] },
      gasTitle("Табель"),
      "Табель недели в формате заказчика и по людям: выделение, копирование, выгрузка в Excel.",
    ),
  component: TabelPage,
});

type View = "customer" | "people";
type Density = "compact" | "normal";

const WEEKDAY = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const dayLabel = (iso: string) =>
  `${WEEKDAY[new Date(`${iso}T00:00:00`).getDay()] ?? ""} ${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

const ALL_METRICS: Metric[] = ["amount", "hours", "rate", "man"];
const METRIC_WIDTH: Record<Metric, number> = { amount: 116, hours: 64, rate: 88, man: 64 };
/** Первый столбец: на компьютере полное название, на телефоне треть экрана, как в Таблицах */
const LABEL_WIDTH = 320;
const LABEL_WIDTH_PHONE = 150;
/** Строка на телефоне: область касания от 44 px (CLAUDE.md, правило 5) */
/** Строка таблицы на телефоне 30 px, как в мобильных таблицах (решение владельца, ADR-082) */
const ROW_PHONE = 30;
/** Ключ выбора «списком / таблицей» на телефоне */
const TABLE_PREF = "gaika-tabel-phone-table";

function metricText(cell: TabelCell, metric: Metric): string {
  const value = metricValue(cell, metric);
  if (value === null) return "";
  switch (metric) {
    case "amount":
      return fmtRub(value);
    case "rate":
      return value.toLocaleString("ru-RU");
    default:
      return value.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
}

function TabelPage() {
  const params = Route.useSearch();
  const { highlight = null, q } = params;
  const patch = useSearchPatch();
  const actor = useGasActor();
  const tabelWeek = useGasTabelWeek(params.week);
  const tabel = useGasTabel(params.week);
  const awaitingNow = useGasAwaitingTime();
  // «Ждём время» и «Внести время» только у текущей недели: прошлая уже не вносится
  const awaiting = tabelWeek.current ? awaitingNow : [];
  const directory = useGasDirectory();
  const exportWeek = useWeekExport(params.week);
  const currentWeekFrom = useGasWeek().from;
  const workCost = useGasWorkCost();
  const clientContour = useIsClientContour();
  const phone = useMediaQuery("(max-width: 767px)", false);
  const order = useMetricOrder();

  /*
   * Вид таблицы кладёт шаг в историю: «Назад» возвращает прежний вид. Фильтры и поиск
   * заменяют текущий шаг (ADR-096)
   */
  const view: View = params.view ?? "customer";
  const setView = (next: View) => patch({ view: next === "people" ? "people" : undefined });
  const [metrics, setMetrics] = useState<Metric[]>(
    actor.canSeeMoney ? ["amount", "hours", "rate"] : ["hours", "man"],
  );
  const [density, setDensity] = useState<Density>("compact");
  const [fullscreen, setFullscreen] = useState(false);
  const [search, setSearchState] = useState(q ?? "");
  const setSearch = (value: string) => {
    setSearchState(value);
    patch({ q: value.trim() ? value : undefined }, { replace: true });
  };
  useEffect(
    () =>
      setSearchState((current) =>
        (current.trim() ? current : undefined) === q ? current : (q ?? ""),
      ),
    [q],
  );
  const groupId = params.group ?? "all";
  const brigadeId = params.brigade ?? "all";
  const onlyDraft = params.draft === true;
  const setGroupId = (value: string) =>
    patch({ group: value === "all" ? undefined : value }, { replace: true });
  const setBrigadeId = (value: string) =>
    patch({ brigade: value === "all" ? undefined : value }, { replace: true });
  const setOnlyDraft = (value: boolean) =>
    patch({ draft: value ? true : undefined }, { replace: true });
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [labelWidthDesk, setLabelWidthDesk] = useState(LABEL_WIDTH);
  const [labelWidthPhone, setLabelWidthPhone] = useState(LABEL_WIDTH_PHONE);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<{ title: string; entryIds: string[] } | null>(null);
  const [asTable, setAsTableState] = useState(false);
  // Выбор «таблицей» на телефоне запоминается: кто работает с сеткой, сразу видит сетку
  useEffect(() => {
    try {
      if (localStorage.getItem(TABLE_PREF) === "1") setAsTableState(true);
    } catch {
      // Приватный режим: остаётся список
    }
  }, []);
  const setAsTable = (value: boolean) => {
    setAsTableState(value);
    try {
      localStorage.setItem(TABLE_PREF, value ? "1" : "0");
    } catch {
      // Приватный режим: выбор живёт до перезагрузки
    }
  };
  const [busy, setBusy] = useState(false);
  const labelWidth = phone ? labelWidthPhone : labelWidthDesk;
  const setLabelWidth = phone ? setLabelWidthPhone : setLabelWidthDesk;
  const rowHeight = phone ? ROW_PHONE : density === "compact" ? 32 : 40;

  // Бригадир денег не видит (ТЗ, п. 5.6): показатели с суммой из колонок убираются
  const chosen = metricOrder(
    metrics.filter((m) => actor.canSeeMoney || (m !== "amount" && m !== "rate")),
    order,
  );
  /*
   * «Кратко / Подробно» (ADR-104, обратная связь 03.12 «табель трудно читать»): кратко — в дне
   * один показатель (сумма, у бригадира часы), подробно — все выбранные, как в файле заказчика.
   * Выбор в адресе: «Назад» возвращает прежний вид
   */
  const brief = params.detail === "brief";
  const shown = brief ? chosen.slice(0, 1) : chosen;
  const setBrief = (value: boolean) => patch({ detail: value ? "brief" : undefined });
  // Одна кнопка, а не пара: панель табеля на 1440 остаётся одной строкой (ADR-081)
  const detailSwitch = (
    <ToggleChip pressed={brief} onChange={setBrief}>
      Кратко
    </ToggleChip>
  );

  /* ---------------- Строки вида «Формат заказчика» ---------------- */
  const filtered = useMemo(() => {
    const text = search.trim().toLowerCase();
    const byId = new Map(tabel.rows.map((r) => [r.id, r]));
    const ancestors = (row: TabelRow): TabelRow[] => {
      const list: TabelRow[] = [];
      for (
        let p = row.parentId ? byId.get(row.parentId) : undefined;
        p;
        p = p.parentId ? byId.get(p.parentId) : undefined
      )
        list.push(p);
      return list;
    };
    const keep = new Set<string>();
    for (const row of tabel.rows) {
      if (row.kind === "total") continue;
      const chain = [row, ...ancestors(row)];
      if (groupId !== "all" && !chain.some((r) => r.id === `g-${groupId}`)) continue;
      if (brigadeId !== "all" && !chain.some((r) => r.id === `b-${brigadeId}`)) continue;
      if (onlyDraft && row.kind === "address" && row.total.status !== "draft") continue;
      if (onlyDraft && row.kind !== "address") continue;
      if (
        text &&
        row.kind === "address" &&
        !chain.some((r) => r.label.toLowerCase().includes(text))
      )
        continue;
      if (text && row.kind !== "address") continue;
      for (const r of chain) keep.add(r.id);
    }
    // Разделы (ADR-080) идут за своим адресом; поиск находит и название раздела
    for (const row of tabel.rows) {
      if (row.kind !== "section" || !row.parentId) continue;
      const parent = byId.get(row.parentId);
      const hit =
        !!text &&
        !onlyDraft &&
        row.label.toLowerCase().includes(text) &&
        !!parent &&
        (groupId === "all" || ancestors(row).some((r) => r.id === `g-${groupId}`)) &&
        (brigadeId === "all" || ancestors(row).some((r) => r.id === `b-${brigadeId}`));
      if (hit) for (const r of [row, ...ancestors(row)]) keep.add(r.id);
      else if (keep.has(row.parentId)) keep.add(row.id);
    }
    // Агрегаты показываются, если под ними что-то осталось; без фильтров — все строки
    const active = text || groupId !== "all" || brigadeId !== "all" || onlyDraft;
    return tabel.rows.filter((row) => row.kind === "total" || !active || keep.has(row.id));
  }, [tabel.rows, search, groupId, brigadeId, onlyDraft]);

  const visible = useMemo(() => visibleTabelRows(filtered, collapsed), [filtered, collapsed]);

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const customerColumns: GridColumn[] = useMemo(
    () =>
      [
        ...tabel.days.map((day) => ({ key: day, group: dayLabel(day) })),
        { key: "total", group: "Итого недели" },
      ].flatMap((part) =>
        shown.map((metric) => ({
          key: `${part.key}:${metric}`,
          group: part.group,
          title: METRIC_SHORT[metric],
          width: widths[`${part.key}:${metric}`] ?? METRIC_WIDTH[metric],
        })),
      ),
    [tabel.days, shown, widths],
  );

  const customerCell = useCallback(
    (r: number, c: number): GridCell => {
      const row = visible[r]!;
      const dayIndex = Math.floor(c / shown.length);
      const metric = shown[c % shown.length]!;
      const cell = dayIndex < tabel.days.length ? row.days[dayIndex]! : row.total;
      return {
        value: metricValue(cell, metric),
        text: metricText(cell, metric),
        // Итоги недели и строка «Итого» не красятся отсутствием записи: это сумма, а не день
        status: dayIndex < tabel.days.length || cell.status === "draft" ? cell.status : null,
        manual: metric === "amount" && cell.manual,
        noEstimate: metric === "amount" && cell.noEstimate,
        entryIds: cell.entryIds,
      };
    },
    [visible, shown, tabel.days.length],
  );

  const gridRows: GridRow[] = visible.map((row) => ({
    id: row.id,
    label: row.label,
    level: row.level,
    kind: row.kind,
    collapsible: row.hasChildren,
    collapsed: collapsed.has(row.id),
    tour: !!highlight && row.kind === "address" && row.total.entryIds.includes(highlight),
  }));

  /* ---------------- Вид «По людям» ---------------- */
  const people = tabel.people.filter(
    (p) =>
      (brigadeId === "all" || p.brigadeId === brigadeId) &&
      (!search.trim() || p.label.toLowerCase().includes(search.trim().toLowerCase())),
  );
  const peopleSum = peopleTotals(people, tabel.days);
  const peopleRows: GridRow[] = [
    ...people.map((p) => ({
      id: p.id,
      label: p.label,
      level: 0,
      kind: "person",
      collapsible: false,
      collapsed: false,
    })),
    {
      id: "people-total",
      label: "Итого",
      level: 0,
      kind: "total",
      collapsible: false,
      collapsed: false,
    },
  ];
  const peopleColumns: GridColumn[] = [
    ...tabel.days.map((day) => ({
      key: day,
      group: dayLabel(day),
      title: "Часы",
      width: widths[day] ?? 72,
    })),
    { key: "total", group: "Итого недели", title: "Часы", width: widths["total"] ?? 80 },
  ];
  const peopleCell = useCallback(
    (r: number, c: number): GridCell => {
      const person = people[r];
      const minutes = person
        ? c < tabel.days.length
          ? person.days[c]!
          : person.total
        : c < tabel.days.length
          ? peopleSum[c] || null
          : peopleSum.reduce((a, v) => a + v, 0) || null;
      const value = minutes === null ? null : Math.round((minutes / 60) * 100) / 100;
      const day = tabel.days[c];
      const weekend = day ? [0, 6].includes(new Date(`${day}T00:00:00`).getDay()) : false;
      return {
        value,
        text: value === null ? "" : value.toLocaleString("ru-RU", { minimumFractionDigits: 2 }),
        status: value === null && weekend ? "off" : null,
        entryIds: person && c < tabel.days.length ? person.entryIds[c]! : [],
      };
    },
    [people, peopleSum, tabel.days],
  );

  /* ---------------- Переход из сценария: ячейка записи ---------------- */
  const [focus, setFocus] = useState<{ row: number; col: number } | null>(null);
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!highlight || handled.current === highlight) return;
    const address = tabel.rows.find(
      (r) => r.kind === "address" && r.total.entryIds.includes(highlight),
    );
    if (!address) return;
    handled.current = highlight;
    // Раскрыть родителей, затем выделить ячейку дня записи
    setCollapsed(new Set());
    const dayIndex = address.days.findIndex((d) => d.entryIds.includes(highlight));
    window.setTimeout(() => {
      const row = visibleTabelRows(filtered, new Set()).findIndex((r) => r.id === address.id);
      if (row >= 0) setFocus({ row, col: Math.max(0, dayIndex) * shown.length });
    }, 0);
  }, [highlight, tabel.rows, filtered, shown.length]);

  /*
   * Переход по ссылке на запись (`?highlight=`): прокрутка к строке один раз, когда она
   * отрисована. Строка помечена `data-tour="report-row"` и в сетке, и в списке телефона
   */
  useEffect(() => {
    if (!highlight) return;
    const frame = requestAnimationFrame(() =>
      document.querySelector('[data-tour="report-row"]')?.scrollIntoView({ block: "center" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [highlight, phone]);

  /* ---------------- Высота сетки до низа окна ---------------- */
  const gridBox = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(240);
  useLayoutEffect(() => {
    // Верх сетки от начала страницы: высота не зависит от прокрутки
    const measure = () =>
      setTop((gridBox.current?.getBoundingClientRect().top ?? 240) + window.scrollY);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [fullscreen, phone, asTable]);
  // Под сеткой строка итогов выделенного и легенда. Телефон: сетка до нижнего меню, под ней
  // только строка итогов (две строки подсказки до первого касания)
  const gridHeight = phone
    ? fullscreen
      ? "calc(100dvh - 76px - 52px - env(safe-area-inset-bottom))"
      : `max(300px, calc(100dvh - ${Math.round(top)}px - var(--bottom-nav-h) - 52px - env(safe-area-inset-bottom)))`
    : `max(320px, calc(100dvh - ${Math.round(fullscreen ? 96 : top)}px - 72px))`;

  // «Во весь экран»: Esc возвращает, если не открыто окно ячейки
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !open && !document.querySelector("[role='dialog']"))
        setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen, open]);

  /* ---------------- Выгрузка ---------------- */
  const download = async (kind: "approved" | "draft") => {
    // Итоговая проверка обязательна перед утверждённой выгрузкой (ADR-053, 5): она на «Неделе»
    if (kind === "approved" && tabelWeek.finalLeft > 0) {
      toast.error("Сначала итоговая проверка", {
        description: `Без ручного подтверждения: ${tabelWeek.finalLeft}. Она на экране «Неделя».`,
      });
      return;
    }
    setBusy(true);
    try {
      const name = await exportWeek(kind);
      recordShow({ gasFile: name });
      track("excel_download");
      toast.success(kind === "approved" ? "Утверждённый файл выгружен" : "Черновик выгружен", {
        description: name,
        duration: 2500,
      });
    } catch (error) {
      toast.error("Выгрузка не удалась", {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };
  const sync = async () => {
    const result = await pushWeekSheet({
      weekFrom: tabel.week.from,
      weekTo: tabel.week.to,
      days: tabel.days,
      rows: tabel.rows,
    });
    if (result.ok) toast.success(sheetStatus(), { description: result.url });
    else toast.info("Таблица не обновлена", { description: result.reason });
  };

  const activeCount = Number(groupId !== "all") + Number(brigadeId !== "all") + Number(onlyDraft);
  const resetFilters = () =>
    patch({ group: undefined, brigade: undefined, draft: undefined }, { replace: true });
  const shownRows = visible.filter((r) => r.kind === "address").length;
  const exportMenu = (wide: boolean, icon = false) => (
    <ExportMenu
      wide={wide}
      icon={icon}
      confirmed={tabelWeek.confirmed}
      unchecked={tabelWeek.unchecked}
      finalLeft={tabelWeek.finalLeft}
      busy={busy}
      onDownload={(kind) => void download(kind)}
      sheetStatus={sheetStatus()}
      sheetConnected={sheetSync.connected}
      onSync={() => void sync()}
    />
  );

  const filterChips = (
    <FilterRow active={activeCount} onReset={resetFilters}>
      {view === "customer" ? (
        <FilterChip
          label="Подразделение"
          value={groupId}
          onChange={setGroupId}
          options={directory.groups.map((g) => ({ value: g.id, label: g.name }))}
        />
      ) : null}
      <FilterChip
        label="Бригада"
        value={brigadeId}
        onChange={setBrigadeId}
        options={directory.brigades.map((b) => ({ value: b.id, label: b.name }))}
      />
      {view === "customer" ? (
        <ToggleChip pressed={onlyDraft} onChange={setOnlyDraft}>
          Только непроверенные
        </ToggleChip>
      ) : null}
    </FilterRow>
  );

  // Компьютер: одна кнопка «Фильтры» с окном и выбранные фильтры чипами в той же панели
  const filterPanel = (
    <>
      <FilterPanel
        active={activeCount}
        onReset={resetFilters}
        summary={`Показано ${shownRows} ${plural(shownRows, "строка", "строки", "строк")}`}
      >
        {view === "customer" ? (
          <FilterGroup
            label="Подразделение"
            value={groupId}
            onChange={setGroupId}
            options={directory.groups.map((g) => ({ value: g.id, label: g.name }))}
          />
        ) : null}
        <FilterGroup
          label="Бригада"
          value={brigadeId}
          onChange={setBrigadeId}
          options={directory.brigades.map((b) => ({ value: b.id, label: b.name }))}
        />
        {view === "customer" ? (
          <section className="px-2">
            <h3 className="pt-1 pb-1.5 type-small text-ink-3">Статус</h3>
            <ToggleChip pressed={onlyDraft} onChange={setOnlyDraft}>
              Только непроверенные
            </ToggleChip>
          </section>
        ) : null}
      </FilterPanel>
      {groupId !== "all" ? (
        <ActiveChip
          label={directory.groups.find((g) => g.id === groupId)?.name ?? "Подразделение"}
          onClear={() => setGroupId("all")}
        />
      ) : null}
      {brigadeId !== "all" ? (
        <ActiveChip
          label={directory.brigades.find((b) => b.id === brigadeId)?.name ?? "Бригада"}
          onClear={() => setBrigadeId("all")}
        />
      ) : null}
      {onlyDraft ? (
        <ActiveChip label="Только непроверенные" onClear={() => setOnlyDraft(false)} />
      ) : null}
    </>
  );

  const people_enabled = tabel.people.length > 0;
  const normRows = workCost.rows
    .filter((row) => row.confirmed && normText(row.norm))
    .map((row) => ({ id: row.object.id, label: row.object.label, text: normText(row.norm)! }));
  const period = `${tabel.week.from.slice(8, 10)}.${tabel.week.from.slice(5, 7)}–${tabel.week.to.slice(8, 10)}.${tabel.week.to.slice(5, 7)}`;

  /*
   * Прошлые недели (ADR-099): стрелки кладут шаг в историю, «Назад» браузера возвращает
   * прежнюю неделю. Текущая неделя без параметра в адресе
   */
  const goWeek = (from: string | null) =>
    patch({ week: from && from !== currentWeekFrom ? from : undefined });
  const weekSwitch = (touch: boolean) => (
    <span
      role="group"
      aria-label="Неделя табеля"
      className={cn("flex min-w-0 items-center gap-1", touch && "gap-0.5")}
    >
      <Button
        variant="quiet"
        size="icon"
        className={cn(touch && "size-11 shrink-0")}
        aria-label={tabelWeek.prev ? "Прошлая неделя" : "Прошлая неделя: записей раньше нет"}
        title="Прошлая неделя"
        disabled={!tabelWeek.prev}
        onClick={() => goWeek(tabelWeek.prev)}
      >
        <ChevronLeft aria-hidden />
      </Button>
      <span
        data-testid="tabel-week"
        aria-live="polite"
        className="min-w-0 truncate text-body-strong tnum"
      >
        {period}
      </span>
      <Button
        variant="quiet"
        size="icon"
        className={cn(touch && "size-11 shrink-0")}
        aria-label={tabelWeek.next ? "Следующая неделя" : "Следующая неделя: это текущая"}
        title="Следующая неделя"
        disabled={!tabelWeek.next}
        onClick={() => goWeek(tabelWeek.next)}
      >
        <ChevronRight aria-hidden />
      </Button>
      {!tabelWeek.current && !touch ? (
        <Button variant="quiet" onClick={() => goWeek(null)}>
          К текущей неделе
        </Button>
      ) : null}
    </span>
  );

  const openCell =
    (rows: GridRow[], cell: (r: number, c: number) => GridCell, columns: GridColumn[]) =>
    (r: number, c: number) => {
      const column = columns[c];
      const row = rows[r];
      if (!column || !row) return;
      setOpen({
        title: `${row.label} · ${column.group}`,
        entryIds: cell(r, c).entryIds,
      });
    };

  const columnsSettings = (
    <>
      <p className="text-meta-strong text-text-2">Показатели в днях</p>
      <ul className="mt-1" aria-label="Показатели">
        {ALL_METRICS.filter((m) => actor.canSeeMoney || (m !== "amount" && m !== "rate")).map(
          (m) => (
            <li key={m}>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-body lg:min-h-control-sm">
                <input
                  type="checkbox"
                  checked={metrics.includes(m)}
                  disabled={metrics.length === 1 && metrics.includes(m)}
                  onChange={(e) =>
                    setMetrics((prev) =>
                      e.target.checked ? [...prev, m] : prev.filter((x) => x !== m),
                    )
                  }
                  className="size-4 accent-[var(--orange-strong)]"
                />
                {METRIC_LABEL[m]}
              </label>
            </li>
          ),
        )}
      </ul>
      <p className="mt-3 text-meta-strong text-text-2">Порядок</p>
      <div role="radiogroup" aria-label="Порядок показателей" className="mt-1 flex gap-2">
        {(
          [
            ["money", "Сначала деньги"],
            ["time", "Сначала время"],
          ] as const
        ).map(([value, text]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={order === value}
            onClick={() => setMetricOrder(value)}
            className={`inline-flex min-h-11 items-center rounded-full px-3 text-body focus-ring lg:min-h-control-sm ${
              order === value ? "bg-pill text-pill-text" : "bg-surface-2 text-text"
            }`}
          >
            {text}
          </button>
        ))}
      </div>
      <Button
        variant="quiet"
        className="mt-3 px-0"
        onClick={() => {
          setWidths({});
          setLabelWidth(320);
        }}
      >
        Сбросить ширину колонок
      </Button>
    </>
  );

  /* Сметы объектов недели прямо из табеля (обратная связь 02.12) */
  const estimatesButton =
    !actor.canSeeMoney || clientContour ? null : (
      <EstimatesButton objectIds={tabelObjectIds(tabel.rows.map((r) => r.id))} />
    );

  /* ---------------- Панель инструментов: одна строка (4.5) ---------------- */
  const toolbar = (
    <div
      role="toolbar"
      aria-label="Панель табеля"
      data-tour="tabel-toolbar"
      className="flex flex-wrap items-center gap-1.5"
    >
      {phone ? (
        <Button variant="outline" onClick={() => setAsTable(false)}>
          Списком
        </Button>
      ) : null}
      {weekSwitch(false)}
      <div role="tablist" aria-label="Вид табеля" className="seg">
        <button
          type="button"
          role="tab"
          aria-selected={view === "customer"}
          onClick={() => setView("customer")}
          className="seg-item focus-ring"
        >
          Формат заказчика
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "people"}
          aria-disabled={!people_enabled}
          title={people_enabled ? undefined : "В записях недели нет поимённого состава"}
          onClick={() => people_enabled && setView("people")}
          className={cn("seg-item focus-ring", !people_enabled && "opacity-50")}
        >
          По людям
        </button>
      </div>
      {view === "customer" ? detailSwitch : null}
      <SearchBar
        className="w-[160px]"
        label="Поиск по адресу и ФИО"
        placeholder="Адрес, ФИО"
        value={search}
        onChange={setSearch}
      />
      {filterPanel}
      <Popover>
        <PopoverTrigger asChild>
          {/* Значком (ADR-081): панель остаётся одной строкой на 1440 вместе с «Выгрузить» */}
          <Button variant="outline" size="icon" aria-label="Колонки" title="Колонки">
            <Columns3 aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 rounded-inset p-3 shadow-floating">
          {columnsSettings}
        </PopoverContent>
      </Popover>
      {/* Плотность и «Во весь экран» значками: панель остаётся одной строкой на 1440 */}
      <Button
        variant="outline"
        size="icon"
        aria-pressed={density === "normal"}
        aria-label={density === "compact" ? "Плотность: плотно" : "Плотность: свободно"}
        title={density === "compact" ? "Плотность: плотно" : "Плотность: свободно"}
        onClick={() => setDensity(density === "compact" ? "normal" : "compact")}
      >
        <Rows3 aria-hidden />
      </Button>
      <Button
        variant="outline"
        size="icon"
        aria-label={fullscreen ? "Свернуть, Esc" : "Во весь экран"}
        title={fullscreen ? "Свернуть, Esc" : "Во весь экран"}
        onClick={() => setFullscreen(!fullscreen)}
      >
        {fullscreen ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
      </Button>
      <span className="ms-auto flex items-center gap-1.5">
        {estimatesButton}
        {exportMenu(false)}
      </span>
    </div>
  );

  /*
   * Телефон, таблица (как мобильные Google Таблицы): одна строка над сеткой. Вид, поиск,
   * фильтры и колонки в шторке «Вид и фильтры», чтобы сетка получила экран
   */
  const filtersActive = activeCount + Number(!!search.trim()) + Number(view === "people");
  const phoneToolbar = (
    <div
      role="toolbar"
      aria-label="Панель табеля"
      data-tour="tabel-toolbar"
      className="flex items-center gap-1.5"
    >
      <Button
        variant="outline"
        size="icon"
        className="size-11 shrink-0 lg:size-9"
        aria-label="Списком"
        title="Списком"
        onClick={() => {
          setFullscreen(false);
          setAsTable(false);
        }}
      >
        <List aria-hidden />
      </Button>
      <div className="min-w-0 flex-1">{weekSwitch(true)}</div>
      <Button
        variant="outline"
        size="icon"
        className="relative size-11 shrink-0 lg:size-9"
        aria-label={filtersActive ? `Вид и фильтры, выбрано ${filtersActive}` : "Вид и фильтры"}
        title="Вид и фильтры"
        onClick={() => setSettingsOpen(true)}
      >
        <SlidersHorizontal aria-hidden />
        {filtersActive ? (
          <span className="absolute -end-1 -top-1 grid h-5 min-w-5 place-items-center rounded-pill bg-flame px-1 type-small text-on-flame tnum">
            {filtersActive}
          </span>
        ) : null}
      </Button>
      <Button
        variant="outline"
        size="icon"
        className="size-11 shrink-0 lg:size-9"
        aria-label={fullscreen ? "Выйти из полноэкранного вида" : "Во весь экран"}
        title={fullscreen ? "Выйти из полноэкранного вида" : "Во весь экран"}
        onClick={() => setFullscreen(!fullscreen)}
      >
        {fullscreen ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
      </Button>
      {exportMenu(false, true)}
    </div>
  );
  const phoneSettings = (
    <AdaptiveSheet
      open={settingsOpen}
      onOpenChange={setSettingsOpen}
      id="tabel-settings"
      title="Вид и фильтры"
      description={`Показано ${shownRows} ${plural(shownRows, "строка", "строки", "строк")}`}
    >
      <div className="flex flex-col gap-4 pb-2">
        <div role="tablist" aria-label="Вид табеля" className="seg self-start">
          <button
            type="button"
            role="tab"
            aria-selected={view === "customer"}
            onClick={() => setView("customer")}
            className="seg-item focus-ring"
          >
            Формат заказчика
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "people"}
            aria-disabled={!people_enabled}
            onClick={() => people_enabled && setView("people")}
            className={cn("seg-item focus-ring", !people_enabled && "opacity-50")}
          >
            По людям
          </button>
        </div>
        {view === "customer" ? <div className="self-start">{detailSwitch}</div> : null}
        <SearchBar
          label="Поиск по адресу и ФИО"
          placeholder="Адрес, ФИО"
          value={search}
          onChange={setSearch}
        />
        {filterChips}
        <div>{columnsSettings}</div>
        <Button className="h-12 w-full" onClick={() => setSettingsOpen(false)}>
          Показать
        </Button>
      </div>
    </AdaptiveSheet>
  );

  /* «Ждём время» (обратная связь 03.12): назначено, а записей за неделю нет */
  const awaitingBlock =
    fullscreen || clientContour || awaiting.length === 0 ? null : <AwaitingTime items={awaiting} />;
  const emptyGrid = (tabel.rows.find((r) => r.kind === "total")?.total.entryIds.length ?? 0) === 0;

  const legend = (
    <ul
      aria-label="Легенда"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-text-2"
    >
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="size-4 rounded-sm border border-line" /> принято
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="size-4 rounded-sm bg-warn-bg" /> ждёт проверки (черновик)
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="size-4 rounded-sm shadow-[inset_0_0_0_1.5px_var(--danger)]" />{" "}
        нет записи по графику
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="size-4 rounded-sm bg-surface-2" /> выходной или день без
        графика
      </li>
      <li>✎ ручная сумма</li>
      <li className="flex items-center gap-1.5">
        <TriangleAlert aria-hidden className="size-4 text-warn" /> нет сметы
      </li>
    </ul>
  );

  /* ---------------- Телефон: список «бригада → объект → день» ---------------- */
  if (phone && !asTable) {
    return (
      <div className="flex flex-col gap-block">
        {weekSwitch(true)}
        <div className="flex items-center gap-2">
          <SearchBar
            className="min-w-0 flex-1"
            label="Поиск по адресу и ФИО"
            placeholder="Адрес, ФИО"
            value={search}
            onChange={setSearch}
          />
          <Button
            variant="outline"
            size="icon"
            className="size-11 shrink-0 lg:size-9"
            aria-label="Открыть как таблицу"
            title="Открыть как таблицу"
            onClick={() => setAsTable(true)}
          >
            <Table2 aria-hidden />
          </Button>
        </div>
        {filterChips}
        <PhoneList
          rows={filtered}
          days={tabel.days}
          money={actor.canSeeMoney}
          highlight={highlight}
        />
        {legend}
        {/* Сверка с файлом заказчика только в его личном контуре (ADR-047) */}
        {clientContour ? <ReconcileBlock /> : null}
        {estimatesButton}
        {exportMenu(true)}
      </div>
    );
  }

  const body =
    view === "people" ? (
      people.length ? (
        <Grid
          label="Табель по людям"
          rows={peopleRows}
          columns={peopleColumns}
          cell={peopleCell}
          labelTitle="Сотрудник"
          labelWidth={labelWidth}
          touch={phone}
          onLabelWidth={setLabelWidth}
          onColumnWidth={(key, w) => setWidths((prev) => ({ ...prev, [key]: w }))}
          rowHeight={rowHeight}
          onToggle={() => undefined}
          onOpen={openCell(peopleRows, peopleCell, peopleColumns)}
          height={gridHeight}
        />
      ) : (
        <EmptyBlock
          icon={Users}
          title="Поимённого состава нет"
          text="Вид включается, когда бригадир отмечает людей в записи."
        />
      )
    ) : (
      <Grid
        label="Табель в формате заказчика"
        rows={gridRows}
        columns={customerColumns}
        cell={customerCell}
        labelTitle={phone ? "Объект" : "Подразделение, бригада, бригадир, объект"}
        labelWidth={labelWidth}
        touch={phone}
        onLabelWidth={setLabelWidth}
        onColumnWidth={(key, w) => setWidths((prev) => ({ ...prev, [key]: w }))}
        rowHeight={rowHeight}
        onToggle={toggle}
        onOpen={openCell(gridRows, customerCell, customerColumns)}
        focus={focus}
        height={gridHeight}
      />
    );

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3",
        fullscreen && "fixed inset-0 z-[60] bg-void p-4",
        fullscreen && phone && "gap-2 px-3 pt-[max(12px,env(safe-area-inset-top))] pb-0",
      )}
    >
      {phone ? phoneToolbar : toolbar}
      {phone ? phoneSettings : null}
      {/* Над сеткой только панель (ADR-081); пустой табель — сначала чего ждём */}
      {awaitingBlock && emptyGrid ? awaitingBlock : null}
      <div ref={gridBox} className="min-w-0">
        {body}
      </div>
      {awaitingBlock && !emptyGrid ? awaitingBlock : null}
      {legend}
      <p className="text-meta text-text-3">
        {tabel.rows.find((r) => r.kind === "total")?.total.entryIds.length ?? 0}{" "}
        {plural(
          tabel.rows.find((r) => r.kind === "total")?.total.entryIds.length ?? 0,
          "запись",
          "записи",
          "записей",
        )}{" "}
        в сетке: принятые и ждущие проверки. В утверждённый Excel идут только принятые.{" "}
        <Link
          to="/gas/week"
          className="inline-flex min-h-control-sm items-center text-meta-strong text-orange focus-ring"
        >
          Закрытие недели
        </Link>
      </p>
      {fullscreen ? null : (
        <>
          <NormVsFactBlock rows={normRows} />
          {/* Сверка с файлом заказчика только в его личном контуре (ADR-047) */}
          {clientContour ? <ReconcileBlock /> : null}
        </>
      )}

      {open ? (
        <CellDialog
          title={open.title}
          entryIds={open.entryIds}
          locked={tabel.locked}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

/** Телефон (4.5): «бригада → объект → день» с тремя числами */
function PhoneList({
  rows,
  days,
  money,
  highlight,
}: {
  rows: TabelRow[];
  days: string[];
  money: boolean;
  highlight: string | null;
}) {
  const [day, setDay] = useState<string | null>(null);
  const brigades = rows.filter((r) => r.kind === "brigade");
  const under = (id: string): TabelRow[] => {
    const children = rows.filter((r) => r.parentId === id);
    return children.flatMap((c) => (c.kind === "address" ? [c] : under(c.id)));
  };
  const triple = (cell: TabelCell) =>
    [
      money && cell.amountRub !== null ? fmtRub(cell.amountRub) : null,
      cell.minutes !== null ? fmtHours(cell.minutes / 60) : null,
      money && cell.revenue !== null ? `${fmtRub(cell.revenue)}/ч` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  if (!brigades.length)
    return <EmptyBlock icon={Users} title="Ничего не найдено" text="Измените поиск." />;
  // Полоса дней (ADR-065): часы всех бригад за день столбиком, касание оставляет один день
  const dayMinutes = days.map((_, i) =>
    brigades.reduce((sum, b) => sum + (b.days[i]?.minutes ?? 0), 0),
  );
  const maxDay = Math.max(1, ...dayMinutes);
  const pickedIndex = day === null ? -1 : days.indexOf(day);
  return (
    <div className="flex flex-col gap-block">
      <p className="-mb-2 px-1 text-meta text-text-2">
        Часы бригад по дням. Нажмите день, чтобы оставить в списке только его.
      </p>
      <div role="group" aria-label="День недели" className="card-v3 flex gap-1 p-1.5">
        {days.map((d, i) => {
          const on = day === d;
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              aria-label={`${dayLabel(d)}: ${dayMinutes[i] ? fmtHours(dayMinutes[i]! / 60) : "записей нет"}`}
              onClick={() => setDay(on ? null : d)}
              className={cn(
                "flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-control px-1 py-2.5 transition-colors focus-ring",
                on ? "bg-inverse text-on-inverse" : "is-hover:bg-surface-2",
              )}
            >
              <span className="type-small opacity-70">{dayLabel(d).slice(0, 2)}</span>
              <span className="flex h-12 w-full max-w-7 items-end overflow-hidden rounded-control bg-surface-2">
                <span
                  className={cn(
                    "bar-gas block w-full rounded-control",
                    on ? "bg-flame" : "bg-ink-3",
                  )}
                  style={{ "--bar": `${(dayMinutes[i]! / maxDay) * 100}%` } as CSSProperties}
                />
              </span>
              <span className="type-small font-semibold tnum">
                {/* С единицей: «65» без «ч» читалось как число записей (финальный обход 26.11) */}
                {dayMinutes[i] ? `${Math.round(dayMinutes[i]! / 60)} ч` : "–"}
              </span>
            </button>
          );
        })}
      </div>
      <ul className="flex flex-col gap-block" aria-label="Табель по бригадам">
        {brigades.map((brigade) => (
          <li key={brigade.id}>
            <details
              className="surface-1 group"
              data-tabel-brigade={brigade.id}
              open={!!highlight && brigade.total.entryIds.includes(highlight)}
            >
              <summary className="flex min-h-row-compact cursor-pointer list-none items-center justify-between gap-3 px-row focus-ring [&::-webkit-details-marker]:hidden">
                <span className="text-body-strong">{brigade.label}</span>
                <span className="text-meta text-text-2 tnum">
                  {pickedIndex >= 0
                    ? triple(brigade.days[pickedIndex]!) || "нет записей"
                    : triple(brigade.total)}
                </span>
              </summary>
              <ul className="border-t border-line">
                {under(brigade.id).map((address) => (
                  <li
                    key={address.id}
                    data-tour={
                      highlight && address.total.entryIds.includes(highlight)
                        ? "report-row"
                        : undefined
                    }
                    className="border-b border-line px-row py-2 last:border-b-0"
                  >
                    <p className="text-body">{address.label}</p>
                    <ul className="mt-1 flex flex-col gap-0.5">
                      {address.days.map((cell, i) =>
                        cell.entryIds.length && (pickedIndex < 0 || pickedIndex === i) ? (
                          <li
                            key={days[i]}
                            className={cn(
                              "flex justify-between gap-2 rounded-sm px-1 text-meta tnum",
                              cell.status === "draft" && "bg-warn-bg italic",
                            )}
                          >
                            <span className="text-text-2">{dayLabel(days[i]!)}</span>
                            <span>{triple(cell)}</span>
                          </li>
                        ) : null,
                      )}
                    </ul>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}
