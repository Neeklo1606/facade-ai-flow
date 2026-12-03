import { completePageHead } from "@/lib/page-head";
import type { AccrualDecision } from "@/api/gas-section-accrual";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, CheckCheck, ChevronDown, ClipboardCheck, Inbox, X } from "lucide-react";
import { ModeSuggestion } from "@/components/gas-ops/review/ModeSuggestion";
import { QueueCard } from "@/components/gas-ops/review/QueueCard";
import { ReviewSummary } from "@/components/gas-ops/review/ReviewSummary";
import { DateInput } from "@/components/ui/kit/date-input";
import {
  ReviewPanel,
  type CorrectInput,
  type DecideResult,
} from "@/components/gas-ops/review/ReviewPanel";
import { StatusPills } from "@/components/gas-ops/review/remarks";
import { useFloatingBottom, useIsDesktop } from "@/components/gas-ops/review/use-layout";
import { ScreenActions, ScreenCounters } from "@/components/gas-ops/shell/screen-header";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SearchBar } from "@/components/ui/kit/controls";
import { FilterChip, FilterRow } from "@/components/gas-ops/filters/FilterChip";
import { EmptyBlock } from "@/components/ui/kit/states";
import {
  CHANNEL_LABEL,
  entryInfo,
  infoCounts,
  INFO_KIND_LABEL,
  isClean,
  remarksOf,
  useGasActions,
  useGasActor,
  useGasAudit,
  useGasDirectory,
  useGasEntry,
  useGasQueue,
  useGasQueueCounts,
  useGasUsers,
  useGasWeek,
  type EntryStatus,
  type EntryView,
  type InfoKind,
  type Remark,
} from "@/api/gas-ops";
import {
  canPickReview,
  canSelectReview,
  filterReviewPeriod,
  useGasReviewSelection,
} from "@/api/gas-review-selection";
import { plural } from "@/lib/format";
import { searchDate, searchOneOf, searchText, useSearchPatch } from "@/lib/gas-ops/url-state";
import { toast, toastUndo } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useBottomLayer } from "@/lib/ui/bottom-layers";

/**
 * Проверка карточками (ADR-074): одна центральная колонка, деталь раскрывается на месте.
 * Чекбокс независим от раскрытия; фильтры и пакетное решение сохраняют правила ADR-073.
 * J/K открывают соседнюю запись, Enter принимает, Esc сворачивает деталь.
 */
type Tab = Extract<EntryStatus, "pending" | "clarify" | "confirmed"> | "all";
type KindFilter = InfoKind | "clean" | "all";

/**
 * Адрес «Проверки» (ADR-096): вкладка статуса, фильтры, период, поиск и открытая запись.
 * «Назад» браузера закрывает открытую запись и возвращает прежнюю вкладку
 */
interface ModerationSearch {
  open?: string | undefined;
  tour?: string | undefined;
  tab?: Tab | undefined;
  kind?: KindFilter | undefined;
  brigade?: string | undefined;
  object?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
}

const TAB_KEYS: readonly Tab[] = ["pending", "clarify", "confirmed", "all"];
const KIND_KEYS: readonly KindFilter[] = ["error", "suspicion", "finance", "clean", "all"];

export const Route = createFileRoute("/gas/moderation")({
  validateSearch: (search: Record<string, unknown>): ModerationSearch => ({
    open: searchText(search["open"]),
    tour: searchText(search["tour"]),
    tab: searchOneOf(search["tab"], TAB_KEYS),
    kind: searchOneOf(search["kind"], KIND_KEYS),
    brigade: searchText(search["brigade"]),
    object: searchText(search["object"]),
    from: searchDate(search["from"]),
    to: searchDate(search["to"]),
    q: searchText(search["q"]),
  }),
  head: () =>
    completePageHead(
      { meta: [{ title: "Проверка записей времени · гайка" }] },
      "Проверка записей времени · гайка",
      "Очередь проверки: принять, исправить с причиной, вернуть на уточнение.",
    ),
  component: ModerationPage,
});

/** Таблетки статусов по образцу ПТО Онлайн (4.3): новые, на уточнении, принятые, все */
const TABS: Tab[] = ["pending", "clarify", "confirmed", "all"];

const TAB_LABEL: Record<Tab, string> = {
  pending: "Новые",
  clarify: "На уточнении",
  confirmed: "Принятые",
  all: "Все",
};

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "Все замечания" },
  { value: "error", label: INFO_KIND_LABEL.error },
  { value: "suspicion", label: INFO_KIND_LABEL.suspicion },
  { value: "finance", label: INFO_KIND_LABEL.finance },
  { value: "clean", label: "Без замечаний" },
];

const DONE_TEXT = {
  confirm: "Принято",
  reject: "Отклонено",
  clarify: "Возвращено на уточнение",
} as const;

interface Item {
  view: EntryView;
  remarks: Remark[];
  clean: boolean;
  fresh: boolean;
}

function ModerationPage() {
  const actor = useGasActor();
  const week = useGasWeek();
  const actions = useGasActions();
  const confirmSelection = useGasReviewSelection();
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkLock = useRef(false);
  const desktop = useIsDesktop();
  const [periodOpen, setPeriodOpen] = useState(false);
  const floatingBottom = useFloatingBottom();
  const directory = useGasDirectory();
  const params = Route.useSearch();
  const patch = useSearchPatch();
  const openParam = params.open;

  /*
   * Вкладка, фильтры, период, поиск и открытая запись живут в адресе (ADR-096). Вкладка и
   * открытие записи кладут шаг в историю, фильтры и поиск заменяют текущий
   */
  const tab: Tab = params.tab ?? "pending";
  const objectId = params.object ?? "all";
  const brigadeId = params.brigade ?? "all";
  const kind: KindFilter = params.kind ?? "all";
  const from = params.from ?? "";
  const to = params.to ?? "";
  const [searchDraft, setSearchDraft] = useState<string | null>(null);
  const search = searchDraft ?? params.q ?? "";
  const filter = (key: string, value: string) =>
    patch({ [key]: value === "all" ? undefined : value, open: undefined }, { replace: true });
  const setKind = (value: KindFilter) => filter("kind", value);
  const setBrigadeId = (value: string) => filter("brigade", value);
  const setObjectId = (value: string) => filter("object", value);
  const setFrom = (value: string) => patch({ from: value || undefined }, { replace: true });
  const setTo = (value: string) => patch({ to: value || undefined }, { replace: true });
  const setSearch = (value: string) => {
    setSearchDraft(value);
    patch({ q: value.trim() ? value : undefined }, { replace: true });
  };
  // Адрес сменился «Назад» или ссылкой: поле поиска берёт значение из адреса
  useEffect(
    () =>
      setSearchDraft((draft) =>
        draft !== null && (draft.trim() ? draft : undefined) === params.q ? draft : null,
      ),
    [params.q],
  );
  const setPeriod = (nextFrom: string, nextTo: string) =>
    patch({ from: nextFrom || undefined, to: nextTo || undefined }, { replace: true });

  const [selected, setSelected] = useState<string | null>(openParam ?? null);
  const sheetOpen = !!openParam;
  /** Открыть запись: шаг истории, «Назад» её закроет. J/K и следующая после решения заменяют */
  const showEntry = useCallback(
    (id: string | null, replace = false) => {
      if (id) setSelected(id);
      patch({ open: id ?? undefined }, { replace });
    },
    [patch],
  );
  const setSheetOpen = (open: boolean) => {
    if (!open) showEntry(null);
  };
  useEffect(() => {
    if (openParam) setSelected(openParam);
  }, [openParam]);
  const [highlight, setHighlight] = useState<string | null>(null);

  const counts = useGasQueueCounts();
  const rows = useGasQueue(tab);
  const pendingRows = useGasQueue("pending");
  const info = useMemo(() => infoCounts(pendingRows), [pendingRows]);
  const users = useGasUsers();
  // Пустая очередь называет время последнего изменения отчёта (финальный промт, 2.3)
  const lastChange = useGasAudit()[0]?.at.slice(11, 16) ?? null;
  const userIds = useMemo(() => new Set(users.map((u) => u.id)), [users]);

  /*
   * Очередь одним списком: записи с замечаниями выше, без замечаний ниже (4.3). Внутри —
   * свежие записи бригадиров первыми: их автор человек из списка входа, а не строка выгрузки.
   */
  const ordered = useMemo(() => {
    const text = search.trim().toLowerCase();
    const items: Item[] = filterReviewPeriod(rows, { objectId, from, to })
      .filter((view) => brigadeId === "all" || view.entry.brigadeId === brigadeId)
      .filter((view) =>
        text
          ? [view.object?.label, view.brigade?.name, view.entry.number, view.author]
              .filter((value): value is string => !!value)
              .some((value) => value.toLowerCase().includes(text))
          : true,
      )
      .map((view) => {
        const entryRemarks = entryInfo(view);
        return {
          view,
          remarks: remarksOf(entryRemarks),
          clean: isClean(entryRemarks),
          fresh: view.entry.source === "mock" && userIds.has(view.entry.createdBy),
        };
      })
      .filter((item) =>
        kind === "all"
          ? true
          : kind === "clean"
            ? item.clean
            : item.remarks.some((r) => r.kind === kind),
      );
    return items.sort(
      (a, b) => Number(a.clean) - Number(b.clean) || Number(b.fresh) - Number(a.fresh),
    );
  }, [rows, objectId, from, to, brigadeId, kind, search, userIds]);

  const clean = useMemo(() => ordered.filter((item) => canSelectReview(item.view)), [ordered]);
  /** Можно отметить флажком: принимаемые, в том числе с замечаниями */
  const pickable = useMemo(() => ordered.filter((item) => canPickReview(item.view)), [ordered]);
  const [askRemarks, setAskRemarks] = useState<Item[] | null>(null);

  // Фильтры не оставляют скрытые записи в пакете.
  useEffect(() => {
    setChecked(new Set());
  }, [tab, objectId, from, to, brigadeId, kind, search]);
  const chosen = pickable.filter((item) => checked.has(item.view.entry.id));
  const chosenWithRemarks = chosen.filter((item) => !canSelectReview(item.view));
  const toggleChecked = (id: string) => {
    setChecked((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const currentId =
    sheetOpen && ordered.some((item) => item.view.entry.id === selected) ? selected : null;
  const current = useMemo(
    () => ordered.find((item) => item.view.entry.id === currentId)?.view ?? null,
    [currentId, ordered],
  );

  const cards = useRef(new Map<string, HTMLButtonElement>());

  /* ---------- ?open=<id>: открыть и подсветить запись (тур, ссылки) ---------- */
  const handledOpen = useRef<string | null>(null);
  const opened = useGasEntry(openParam ?? null);
  const openStatus = opened?.entry.status ?? null;
  useEffect(() => {
    if (!openParam || !openStatus || handledOpen.current === openParam) return;
    handledOpen.current = openParam;
    // Запись по ссылке из другой вкладки статуса: вкладка подстраивается под неё в том же шаге
    if (tab !== "all" && tab !== openStatus) {
      const target = (TABS as string[]).includes(openStatus) ? (openStatus as Tab) : "all";
      patch({ tab: target === "pending" ? undefined : target }, { replace: true });
    }
    setHighlight(openParam);
    const timer = window.setTimeout(() => setHighlight(null), 4000);
    window.setTimeout(() => {
      cards.current.get(openParam)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 120);
    return () => window.clearTimeout(timer);
    // Вкладка читается в момент перехода по ссылке, а не следит за ней
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openParam, openStatus]);

  /** Следующая запись после решения: ниже по списку, иначе выше */
  const nextAfter = useCallback(
    (id: string): string | null => {
      const index = ordered.findIndex((item) => item.view.entry.id === id);
      const next = ordered[index + 1] ?? ordered[index - 1];
      return next?.view.entry.id ?? null;
    },
    [ordered],
  );

  const undo = useCallback(
    async (id: string) => {
      const result = await actions.undoReview(id);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setSelected(id);
    },
    [actions],
  );

  const decide = useCallback(
    async (
      view: EntryView,
      action: "confirm" | "reject" | "clarify",
      comment?: string,
      accrual?: AccrualDecision,
    ): Promise<DecideResult> => {
      const id = view.entry.id;
      const next = nextAfter(id);
      const result = await actions.review({ id, action, comment, accrual });
      if (!result.ok) {
        toast.error(result.message);
        return { ok: false, message: result.message };
      }
      toastUndo(
        DONE_TEXT[action],
        () => void undo(id),
        `${view.entry.number}, ${view.object?.label ?? ""}`,
      );
      // Решённая запись уходит из таблетки: открываем следующую, фильтры не трогаем
      if (tab !== "all") {
        handledOpen.current = next;
        showEntry(next, true);
      }
      return { ok: true };
    },
    [actions, nextAfter, tab, undo, showEntry],
  );

  const correct = useCallback(
    async (view: EntryView, input: CorrectInput): Promise<DecideResult> => {
      const result = await actions.updateEntry({ id: view.entry.id, ...input });
      if (!result.ok) return { ok: false, message: result.message };
      toast.success("Исправлено", {
        description: `${view.entry.number}: изменение и причина записаны в историю. Теперь запись можно принять.`,
      });
      return { ok: true };
    },
    [actions],
  );

  /*
   * «Принять N без замечаний» выполняется сразу, без диалога (ADR-045, принцип 8): действие
   * обратимое, отмена в тосте 6 секунд. Только записи без ошибок данных и подозрений.
   */
  const confirmList = async (list: Item[], withRemarks = false) => {
    if (bulkLock.current || list.length === 0) return;
    bulkLock.current = true;
    setBulkBusy(true);
    try {
      const { done, failed } = await confirmSelection(
        list.map((item) => item.view.entry.id),
        { withRemarks },
      );
      setChecked((previous) => new Set([...previous].filter((id) => !done.includes(id))));
      if (done.length) {
        toastUndo(
          `Принято ${done.length} ${plural(done.length, "запись", "записи", "записей")}`,
          () => {
            void (async () => {
              let undone = 0;
              for (const id of done) {
                const result = await actions.undoReview(id);
                if (result.ok) undone += 1;
                else toast.error(result.message);
              }
              if (undone) toast.success(`Отменено: ${undone}`);
            })();
          },
          "Часы учтены в табеле на исходные даты и объекты",
        );
        if (currentId && done.includes(currentId)) showEntry(null, true);
      }
      if (failed.length)
        toast.error(`Не принято: ${failed.length}`, { description: failed[0]?.message });
    } finally {
      bulkLock.current = false;
      setBulkBusy(false);
    }
  };

  /* ---------- Клавиши на компьютере: J и K по списку, Enter принимает ---------- */
  useEffect(() => {
    if (!actor.canReview || bulkBusy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!desktop) return;
      if (document.querySelector("[role='dialog'], [role='alertdialog'], [role='menu']")) return;
      if (document.getElementById("reason-title")) return;
      if (event.key === "Escape") {
        if (!currentId) return;
        showEntry(null);
        cards.current.get(currentId ?? "")?.focus();
        return;
      }
      const index = ordered.findIndex((item) => item.view.entry.id === currentId);
      if (event.code === "KeyJ" || event.code === "KeyK") {
        event.preventDefault();
        const step = event.code === "KeyJ" ? 1 : -1;
        const next = ordered[Math.min(ordered.length - 1, Math.max(0, index + step))];
        if (!next) return;
        handledOpen.current = next.view.entry.id;
        showEntry(next.view.entry.id, true);
        cards.current.get(next.view.entry.id)?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (event.key === "Enter" && current) {
        // Клавиша на кнопке раскрытия выполняет её действие и не принимает часы.
        if (target?.closest("button, a")) return;
        if (current.entry.status === "confirmed") return;
        event.preventDefault();
        void decide(current, "confirm");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktop, actor.canReview, bulkBusy, ordered, currentId, current, decide, showEntry]);

  if (!actor.canReview) {
    return (
      <div className="card-v3 mx-auto mt-6 max-w-[520px] p-6 text-center">
        <ClipboardCheck className="mx-auto size-8 text-text-3" aria-hidden />
        <h2 className="mt-3 text-[18px] font-semibold">Проверку ведёт менеджер</h2>
        <p className="mt-1 text-[14px] leading-5 text-text-2">
          Войдите как менеджер проверки или администратор, чтобы работать с очередью.
        </p>
      </div>
    );
  }

  const openEntry = (id: string) => {
    handledOpen.current = id;
    setSelected(id);
    showEntry(currentId === id ? null : id);
  };

  const panel = current ? (
    <ReviewPanel
      key={current.entry.id}
      view={current}
      layout="inline"
      floatingBottom={floatingBottom}
      canDecide={actor.canReview && !bulkBusy}
      onConfirm={(accrual) => void decide(current, "confirm", undefined, accrual)}
      onDecide={(action, comment) => decide(current, action, comment)}
      onUndoAuto={() =>
        void actions
          .undoAutoAccept(current.entry.id)
          .then((result) =>
            result.ok
              ? toast.success(`${current.entry.number} снова в очереди проверки`)
              : toast.error(result.message),
          )
      }
      onCorrect={(input) => correct(current, input)}
      onClose={() => setSheetOpen(false)}
    />
  ) : null;

  const activeFilters =
    Number(objectId !== "all") +
    Number(brigadeId !== "all") +
    Number(kind !== "all") +
    Number(!!from) +
    Number(!!to);
  const resetFilters = () =>
    patch(
      { from: undefined, to: undefined, object: undefined, brigade: undefined, kind: undefined },
      { replace: true },
    );

  // Объекты и бригады только те, что есть в очереди: длинный справочник тут не нужен
  const queueObjects = [...new Map(rows.map((v) => [v.entry.objectId, v.object])).entries()];
  const queueBrigades = [...new Map(rows.map((v) => [v.entry.brigadeId, v.brigade])).entries()];
  const objectName = (id: string) => directory.objects.find((o) => o.id === id)?.label ?? "Объект";

  // Счётчики типов не складываются: у одной записи может быть и подозрение, и финансы (2.3)
  const counters = [
    `${counts.pending} ${plural(counts.pending, "новая", "новые", "новых")}`,
    info.errors ? `${info.errors} с ошибкой данных` : null,
    info.suspicions ? `${info.suspicions} с подозрением` : null,
    info.finance ? `${info.finance} без полной стоимости` : null,
    counts.clarify ? `${counts.clarify} на уточнении` : null,
  ].filter((part): part is string => !!part);

  const bulk = (
    <Button
      data-tour="review-accept-clean"
      onClick={() => {
        // Среди выбранных есть записи с замечаниями: принимаем только после явного «да»
        if (chosenWithRemarks.length) setAskRemarks(chosen);
        else void confirmList(chosen.length ? chosen : clean);
      }}
      disabled={bulkBusy || (clean.length === 0 && chosen.length === 0)}
      className={cn("max-lg:h-12 max-lg:w-full")}
    >
      <CheckCheck aria-hidden />
      {bulkBusy
        ? "Подтверждаю…"
        : chosen.length
          ? `Подтвердить выбранные (${chosen.length})`
          : `Принять ${clean.length} без замечаний`}
    </Button>
  );

  const stickyBulk = !desktop && tab === "pending" && (clean.length > 0 || chosen.length > 0);

  const count = (key: (v: (typeof rows)[number]) => string) => {
    const map = new Map<string, number>();
    for (const v of rows) map.set(key(v), (map.get(key(v)) ?? 0) + 1);
    return map;
  };
  const byObject = count((v) => v.entry.objectId);
  const byBrigade = count((v) => v.entry.brigadeId);
  const periodText =
    from || to
      ? `${from ? from.slice(8, 10) + "." + from.slice(5, 7) : "начало"}–${to ? to.slice(8, 10) + "." + to.slice(5, 7) : "конец"}`
      : "все даты";
  /*
   * Период на компьютере — чип в строке счётчиков, поля раскрываются над очередью по нажатию.
   * Постоянная строка полей сдвигала первую карточку на 1440 ниже 200 px (ADR-061, приёмка T8)
   */
  const periodChip = (
    <button
      type="button"
      aria-label="Настроить период проверки"
      aria-expanded={periodOpen}
      aria-controls="review-period"
      data-active={from || to ? true : undefined}
      onClick={() => setPeriodOpen((value) => !value)}
      className="filter-chip filter-chip-sm focus-ring"
    >
      <CalendarDays aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 truncate">
        {periodText.charAt(0).toUpperCase() + periodText.slice(1)}
      </span>
      <ChevronDown aria-hidden className="filter-chip-caret size-4 shrink-0" />
    </button>
  );
  const filters = (compact: boolean) => (
    <FilterRow active={activeFilters} onReset={resetFilters}>
      <FilterChip
        label="Тип замечания"
        compact={compact}
        className="filter-chip-sm"
        allLabel={compact ? "Все замечания" : "все"}
        value={kind}
        onChange={(value) => setKind(value as KindFilter)}
        options={KIND_OPTIONS.filter((o) => o.value !== "all")}
      />
      <FilterChip
        label="Бригада"
        compact={compact}
        className="filter-chip-sm"
        allLabel={compact ? "Все бригады" : "все"}
        value={brigadeId}
        onChange={setBrigadeId}
        options={queueBrigades.map(([id, brigade]) => ({
          value: id,
          label: brigade?.name ?? id,
          hint: String(byBrigade.get(id) ?? 0),
        }))}
      />
      <FilterChip
        label="Объект"
        compact={compact}
        className="filter-chip-sm"
        allLabel={compact ? "Все объекты" : "все"}
        value={objectId}
        onChange={setObjectId}
        options={queueObjects.map(([id, object]) => ({
          value: id,
          label: object?.label ?? objectName(id),
          hint: object?.code ?? String(byObject.get(id) ?? 0),
        }))}
      />
    </FilterRow>
  );

  /*
   * Выбор доступных записей. На компьютере в строке счётчиков шапки, а не отдельной строкой
   * над очередью: первая карточка остаётся не ниже 200 px на 1440 (ADR-061, приёмка T8)
   */
  const selectAll = (
    <>
      <label
        className={`flex cursor-pointer items-center gap-2 ${desktop ? "min-h-control-sm text-meta text-text-2" : "min-h-11 text-meta-strong text-text-2"}`}
      >
        <input
          type="checkbox"
          aria-label="Выбрать все доступные записи"
          ref={(node) => {
            if (node)
              node.indeterminate =
                chosen.length > 0 && !clean.every((item) => checked.has(item.view.entry.id));
          }}
          disabled={bulkBusy || clean.length === 0}
          checked={clean.length > 0 && clean.every((item) => checked.has(item.view.entry.id))}
          onChange={(event) =>
            setChecked(
              event.target.checked ? new Set(clean.map((item) => item.view.entry.id)) : new Set(),
            )
          }
          className="size-5 accent-orange"
        />
        {desktop ? "Выбрать" : "Выбрать доступные"}
      </label>
      <span role="status" className={chosen.length ? "text-meta text-text-2" : "sr-only"}>
        Выбрано: {chosen.length}
      </span>
      {chosen.length ? (
        <Button
          variant="quiet"
          size={desktop ? "icon" : "default"}
          aria-label={desktop ? "Снять выбор" : undefined}
          title={desktop ? "Снять выбор" : undefined}
          disabled={bulkBusy}
          onClick={() => setChecked(new Set())}
          className={desktop ? "size-control-sm" : undefined}
        >
          {desktop ? <X aria-hidden /> : "Снять выбор"}
        </Button>
      ) : null}
    </>
  );

  return (
    <div className="mx-auto w-full max-w-5xl min-w-0">
      {/*
       * Шапка (чек-листы Filtering items и Button): справа от заголовка поиск и одна главная
       * кнопка. Фильтры с названием («Бригада · все») строкой ниже, рядом со статусами.
       * Пустая очередь: кнопки «Принять 0» нет, действовать нечем
       */}
      <ScreenActions>
        {desktop ? (
          <>
            <p
              className="min-w-0 max-w-xs truncate text-meta text-text-2"
              title={counters.join(" · ")}
              data-testid="queue-summary"
            >
              {counters.join(" · ")}
            </p>
            <SearchBar
              className="w-[220px] [&_input]:h-control-sm"
              label="Поиск в очереди"
              placeholder="Номер, объект, бригада"
              value={search}
              onChange={setSearch}
            />
            {pickable.length ? selectAll : null}
          </>
        ) : null}
        {stickyBulk || counts.pending === 0 ? null : bulk}
      </ScreenActions>

      {/*
       * Телефон (PROMPT_UX_FINAL 3.2, ADR-068): «Принять N без замечаний» липкой кнопкой над
       * нижней панелью, пока в очереди есть что принять. Слой регистрирует высоту, и
       * последняя карточка очереди не уходит под кнопку
       */}
      {stickyBulk ? <StickyBulk>{bulk}</StickyBulk> : null}

      <ModeSuggestion />

      {/* Пока очередь не пуста, счётчики в строке над ней: очередь сразу под шапкой */}
      {tab === "pending" && counts.pending === 0 ? (
        <ReviewSummary
          clarify={counts.clarify}
          confirmed={counts.confirmed}
          lastChange={lastChange}
        />
      ) : null}

      <ScreenCounters>
        <div
          className={`flex min-w-0 items-center gap-x-4 gap-y-2 ${desktop ? "flex-nowrap" : "flex-wrap"}`}
          data-tour="review-tabs"
        >
          <StatusPills
            label="Статус записи"
            value={tab}
            onChange={(value) => {
              setSelected(null);
              patch({ tab: value === "pending" ? undefined : value, open: undefined });
            }}
            options={TABS.map((value) => ({
              value,
              label: TAB_LABEL[value],
              count:
                value === "all"
                  ? counts.pending +
                    counts.clarify +
                    counts.confirmed +
                    counts.rejected +
                    counts.draft
                  : counts[value],
            }))}
          />
          {desktop ? (
            <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
              {filters(false)}
              {periodChip}
            </div>
          ) : (
            <p
              className="w-full min-w-0 truncate text-meta text-text-2"
              title={counters.join(" · ")}
              data-testid="queue-summary"
            >
              {counters.join(" · ")}
            </p>
          )}
        </div>
      </ScreenCounters>

      {desktop ? null : (
        <div className="mb-3 flex items-center gap-2">
          <SearchBar
            className="min-w-0 flex-1"
            label="Поиск в очереди"
            placeholder="Номер, объект, бригада"
            value={search}
            onChange={setSearch}
          />
        </div>
      )}
      {/*
       * Телефон (ADR-082): период и фильтры одной строкой компактных чипов с прокруткой вбок,
       * как на компьютере. Раньше это были три строки по 48 px и очередь начиналась с середины
       */}
      {desktop ? null : (
        <div
          className="-mx-gutter mb-2 flex items-center gap-2 overflow-x-auto px-gutter [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          data-testid="review-phone-filters"
        >
          {periodChip}
          {filters(true)}
        </div>
      )}
      {periodOpen ? (
        <div
          id="review-period"
          className="mb-3 flex flex-wrap items-end gap-3"
          role="group"
          aria-label="Период проверки"
        >
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-meta text-text-2 sm:max-w-48">
            Дата с
            <DateInput
              aria-label="Дата с"
              value={from}
              max={to || undefined}
              onChange={setFrom}
              clearable
            />
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-meta text-text-2 sm:max-w-48">
            Дата по
            <DateInput
              aria-label="Дата по"
              value={to}
              min={from || undefined}
              onChange={setTo}
              clearable
            />
          </label>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Button variant="secondary" onClick={() => setPeriod(week.from, week.to)}>
              Неделя отчёта
            </Button>
            <Button variant="quiet" onClick={() => setPeriod("", "")}>
              Все даты
            </Button>
            <span className="text-meta text-text-3">
              {!from && !to ? "Все даты · " : "Период задан · "}неделя {week.from.slice(8, 10)}.
              {week.from.slice(5, 7)}–{week.to.slice(8, 10)}.{week.to.slice(5, 7)}.
              {week.to.slice(0, 4)}
            </span>
          </div>
          {from && to && from > to ? (
            <p role="alert" className="text-meta text-warn">
              Начало периода позже окончания
            </p>
          ) : null}
        </div>
      ) : null}
      {pickable.length && !desktop ? (
        <div className="mb-2 flex flex-wrap items-center gap-3">{selectAll}</div>
      ) : null}

      {/*
       * Подсказку читают у чекбоксов карточек (aria-describedby): отдельной строкой над очередью
       * её нет ни на компьютере, ни на телефоне (ADR-082)
       */}
      <p id="review-selection-help" className="sr-only">
        Записи с замечаниями можно отметить: перед принятием покажем их замечания
      </p>
      <AlertDialog
        open={askRemarks !== null}
        onOpenChange={(open) => (open ? undefined : setAskRemarks(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Принять выбранные вместе с замечаниями: {chosenWithRemarks.length}?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-1 text-body text-text-2">
                {chosenWithRemarks.slice(0, 6).map((item) => (
                  <span key={item.view.entry.id}>
                    {item.view.entry.number}:{" "}
                    {item.remarks.map((r) => r.label).join(", ") || "есть замечания"}
                  </span>
                ))}
                {chosenWithRemarks.length > 6 ? (
                  <span>и ещё {chosenWithRemarks.length - 6}</span>
                ) : null}
                <span>Отменить можно в тосте 6 секунд.</span>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Проверю по одной</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const list = askRemarks ?? [];
                setAskRemarks(null);
                void confirmList(list, true);
              }}
            >
              Принять {askRemarks?.length ?? 0}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="min-w-0">
        <div className="min-w-0">
          {ordered.length === 0 &&
          tab === "pending" &&
          counts.pending === 0 &&
          !activeFilters &&
          !search ? null : ordered.length === 0 ? (
            // Пустая очередь «Новые» уже сказана итогом выше: второй карточки «Всё проверено» нет
            <EmptyBlock
              icon={tab === "pending" && !activeFilters && !search ? CheckCheck : Inbox}
              title={
                activeFilters || search
                  ? "По фильтрам ничего нет"
                  : tab === "pending"
                    ? lastChange
                      ? `Всё проверено, отчёт обновлён в ${lastChange}`
                      : "Всё проверено"
                    : "Здесь пусто"
              }
              text={
                activeFilters || search
                  ? "Сбросьте фильтры или поиск, чтобы увидеть всю очередь"
                  : tab === "pending"
                    ? "Новые записи бригадиров появятся здесь"
                    : "В этом состоянии записей нет"
              }
              action={
                activeFilters || search ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSearchDraft("");
                      patch(
                        {
                          from: undefined,
                          to: undefined,
                          object: undefined,
                          brigade: undefined,
                          kind: undefined,
                          q: undefined,
                        },
                        { replace: true },
                      );
                    }}
                  >
                    Сбросить фильтры
                  </Button>
                ) : (
                  <Button variant="outline" asChild>
                    <Link to="/gas/entries">Открыть журнал</Link>
                  </Button>
                )
              }
            />
          ) : (
            <ul
              aria-label="Очередь проверки"
              data-tour="review-queue"
              className="flex flex-col gap-3"
            >
              {ordered.map((item) => {
                const id = item.view.entry.id;
                return (
                  <li key={id} className="surface-1 min-w-0 overflow-hidden">
                    <div className="flex items-center">
                      {item.view.entry.status === "pending" ? (
                        <label
                          className="flex shrink-0 items-center justify-center"
                          style={{ minWidth: 48, minHeight: 48 }}
                          title={
                            canSelectReview(item.view)
                              ? "Выбрать для подтверждения"
                              : canPickReview(item.view)
                                ? "Есть замечания: перед принятием спросим подтверждение"
                                : "Сначала исправьте запись"
                          }
                        >
                          <input
                            type="checkbox"
                            aria-label={`Выбрать ${item.view.entry.number}`}
                            aria-describedby={
                              !canPickReview(item.view) ? "review-selection-help" : undefined
                            }
                            checked={canPickReview(item.view) && checked.has(id)}
                            disabled={bulkBusy || !canPickReview(item.view)}
                            onChange={() => toggleChecked(id)}
                            className="size-5 accent-orange"
                          />
                        </label>
                      ) : null}
                      <QueueCard
                        ref={(node) => {
                          if (node) cards.current.set(id, node);
                          else cards.current.delete(id);
                        }}
                        view={item.view}
                        remarks={item.remarks}
                        fresh={item.fresh}
                        active={currentId === id}
                        expanded={currentId === id}
                        controls={`review-detail-${id}`}
                        roomy
                        highlight={highlight === id}
                        showStatus={tab === "all"}
                        onOpen={() => openEntry(id)}
                      />
                    </div>
                    {currentId === id ? (
                      <div
                        id={`review-detail-${id}`}
                        role="region"
                        aria-label={`Подробности ${item.view.entry.number}`}
                        className="border-t border-line"
                      >
                        <dl className="grid grid-cols-2 gap-3 px-gutter pt-4 text-meta sm:grid-cols-3">
                          <div>
                            <dt className="text-text-3">Автор</dt>
                            <dd>{item.view.author ?? "Автор не указан"}</dd>
                          </div>
                          <div>
                            <dt className="text-text-3">Внесено</dt>
                            <dd>{`${item.view.entry.createdAt.slice(8, 10)}.${item.view.entry.createdAt.slice(5, 7)}.${item.view.entry.createdAt.slice(0, 4)} · ${item.view.entry.createdAt.slice(11, 16)}`}</dd>
                          </div>
                          <div>
                            <dt className="text-text-3">Источник</dt>
                            <dd>
                              {item.view.entry.channel
                                ? CHANNEL_LABEL[item.view.entry.channel]
                                : "Канал не сохранён"}
                            </dd>
                          </div>
                        </dl>
                        {panel}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/** Липкая панель массового действия над нижней панелью телефона */
function StickyBulk({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useBottomLayer("review-bulk", ref);
  return (
    <div
      ref={ref}
      data-sticky-bulk
      className="gas-sticky-bulk fixed inset-x-0 z-20 px-4 pt-3 pb-3"
      style={{ bottom: "var(--tabbar-inset, 0px)" }}
    >
      {children}
    </div>
  );
}
