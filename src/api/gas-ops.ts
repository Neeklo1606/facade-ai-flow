/**
 * Слой данных газового направления (ADR-001, п. 5; ADR-043).
 *
 * Экраны и компоненты берут отсюда и готовые цифры, и действия, и подписи. Порт, домен
 * и адаптер ниже этого слоя: когда демо-адаптер сменится на сервер, экраны не изменятся.
 */
import { reportSections, sectionLabel } from "@/domain/gas-ops/section-accrual";
import { sheetSyncDemo } from "@/adapters/gas-ops/sheet-sync-demo";
import {
  factReportSheet,
  nextPushAt,
  sheetStatusText,
  type WeekSheet,
} from "@/domain/gas-ops/cloud-sheet";
import type { SheetSyncPort, SheetSyncResult } from "@/ports/sheet-sync";
import { dataSource } from "@/api/config";
import { useCallback, useMemo } from "react";
import {
  effectiveMinutes,
  fmtDuration,
  fmtHours,
  fmtRate,
  fmtRub,
  formatClock,
  hoursOfMinutes,
  type MinutesResult,
} from "@/domain/gas-ops/calc";
import {
  ENTRY_STATUS_LABEL,
  FLAG_LABEL,
  ROLE_LABEL,
  type DataSource,
  type EntryFlag,
  type EntryStatus,
  type Estimate,
  type Role,
  type TimeEntry,
  type User,
  type WorkObject,
} from "@/domain/gas-ops/model";
import {
  analyticRows,
  customerFormatRows,
  type AnalyticRow,
  type ReportMode,
  type ReportRow,
} from "@/domain/gas-ops/report";
import {
  allowedObjects,
  brigadeCards,
  busyIntervals,
  clashOf,
  dayObjects,
  dashboardMetrics,
  entryView,
  myEntries,
  objectCards,
  queue,
  queueCounts,
  type BrigadeCard,
  type BusyInterval,
  type DashboardMetrics,
  type EntryView,
  type ObjectCard,
} from "@/domain/gas-ops/view";
import {
  useGasAction,
  useGasActor,
  useGasData,
  useGasHydration,
  useGasOps,
  useGasServerStatus,
  useGasSnapshot,
  type GasActor,
  type GasServerStatus,
} from "@/lib/gas-ops/use-gas-ops";
import type { CreateEntryInput, ReviewInput, UpdateEntryInput } from "@/ports/gas-ops";
import { fieldFor, type FieldEntry, type FieldSnapshot } from "@/domain/gas-ops/field";
import {
  CREW_ROLE_LABEL,
  crewOn,
  crewSummary,
  fmtManHours,
  headcountOf,
  manMinutesOf,
  type CrewMember,
  type PersonInput,
  type Rate,
} from "@/domain/gas-ops/crew";
import {
  accruedByDay,
  blockingReasons,
  closeReasons,
  coverage,
  expectations,
  periodState,
  weekMetrics,
  weekReadyNotice,
  type Acceptance,
  type CloseReason,
  type Expectation,
  type PeriodState,
  type PeriodVersion,
  type WeekMetrics,
  type WeekReady,
} from "@/domain/gas-ops/week";
import { CHANNEL_LABEL, type EntryChannel } from "@/domain/gas-ops/model";
import { AUTO_ACTOR, finalCheckList } from "@/domain/gas-ops/review-policy";
import {
  awaitingTime,
  peopleRows,
  tabelRows,
  type PersonRow,
  type TabelRow,
} from "@/domain/gas-ops/tabel";
import { downloadWeekXlsx } from "@/lib/gas-ops/export";
import {
  firstEntryDay,
  weekLabel,
  weekNav,
  type ReportWeek,
  type WeekNav,
} from "@/domain/gas-ops/week-nav";
import { staffRows, type StaffRow } from "@/domain/gas-ops/staff";
import {
  CUSTOMER_DAY_HEADERS,
  CUSTOMER_PROFILE,
  profileCheck,
  type ExportProfile,
  type ProfileCheck,
} from "@/domain/gas-ops/export-profile";

export {
  ENTRY_STATUS_LABEL,
  FLAG_LABEL,
  ROLE_LABEL,
  fmtDuration,
  fmtHours,
  fmtRate,
  fmtRub,
  formatClock,
  hoursOfMinutes,
  useGasActor,
  useGasHydration,
  useGasServerStatus,
};
export type { GasServerStatus };

export { clashOf };

export {
  CHANNEL_LABEL,
  CREW_ROLE_LABEL,
  blockingReasons,
  crewSummary,
  fmtManHours,
  headcountOf,
  manMinutesOf,
};
export type {
  Acceptance,
  CloseReason,
  CrewMember,
  EntryChannel,
  Expectation,
  FieldEntry,
  FieldSnapshot,
  PeriodState,
  PeriodVersion,
  PersonInput,
  Rate,
  WeekMetrics,
};

/**
 * Интерфейс бригадира (ADR-056): та же выборка, что отдаёт порт, — без сумм и чужих бригад.
 * Менеджер и администратор смотрят им за выбранную бригаду
 */
/** Бригада, за которую смотрят ввод менеджер и администратор (ADR-069): не демо-id вслепую */
export function useGasViewBrigade(): string | null {
  const brigades = useGasSnapshot().brigades;
  return useMemo(() => viewBrigadeId(brigades), [brigades]);
}

export function useGasField(brigadeId?: string | null): FieldSnapshot {
  const data = useGasSnapshot();
  return useMemo(() => fieldFor(data, brigadeId), [data, brigadeId]);
}

export interface GasWeekView {
  metrics: WeekMetrics;
  byDay: { day: string; value: number | null }[];
  coverage: { received: number; expected: number; missing: Expectation[] };
  /** Источник ожидания: график заказчика, демо-назначения или ничего */
  expectationSource: "schedule" | "assignment" | null;
  reasons: CloseReason[];
  period: PeriodState;
  /** С пятницы 18:00 открытая неделя «готова к закрытию» (ADR-063, 1.5) */
  ready: WeekReady | null;
  /** По объектам: подтверждённое, часы, человеко-часы, выработка, готовность */
  objects: {
    id: string;
    label: string;
    code: string;
    minutes: number;
    manMinutes: number | null;
    accruedRub: number;
    outputPerHour: number | null;
    ready: boolean;
  }[];
}

/** Неделя руководителя: показатели, полнота, причины, версии (ADR-056, 5) */
export function useGasWeekView(): GasWeekView {
  const data = useGasSnapshot();
  return useMemo(() => {
    const days = data.week.days;
    const expected = expectations({
      days,
      brigades: data.brigades,
      objects: data.objects,
      schedule: data.schedule,
      assignments: data.assignments,
    });
    const cov = coverage(expected, data.entries);
    const reasons = closeReasons({
      days,
      entries: data.entries,
      estimates: data.estimates,
      objects: data.objects,
      brigades: data.brigades,
      crew: data.crew,
      finalChecks: data.finalChecks,
      missing: cov.missing,
    });
    const week = new Set(days);
    const own = data.entries.filter((e) => week.has(e.day) && e.status !== "rejected");
    const blocked = new Set(reasons.flatMap((r) => r.entryIds));
    const objects = [...new Set(own.map((e) => e.objectId))].map((id) => {
      const object = data.objects.find((o) => o.id === id);
      const list = own.filter((e) => e.objectId === id);
      const confirmed = list.filter((e) => e.status === "confirmed");
      const minutes = confirmed.reduce((a, e) => a + e.minutes, 0);
      const man = confirmed.map(manMinutesOf);
      const accruedRub = confirmed.reduce((a, e) => a + (e.amountRub ?? 0), 0);
      return {
        id,
        label: object?.label ?? "Объект",
        code: object?.code ?? "",
        minutes,
        manMinutes:
          man.length && man.every((m) => m !== null)
            ? man.reduce<number>((a, m) => a + (m ?? 0), 0)
            : null,
        accruedRub,
        outputPerHour: minutes > 0 ? Math.round(accruedRub / (minutes / 60)) : null,
        ready: list.every((e) => e.status === "confirmed" && !blocked.has(e.id)),
      };
    });
    const period = periodState(data.periods, data.week.from);
    const metrics = weekMetrics(data.entries, days, data.rates);
    const clock = new Date();
    return {
      metrics,
      byDay: accruedByDay(data.entries, days),
      coverage: cov,
      expectationSource: expected[0]?.source ?? null,
      reasons,
      period,
      ready: weekReadyNotice({
        weekFrom: data.week.from,
        now: `${data.today}T${String(clock.getHours()).padStart(2, "0")}:${String(clock.getMinutes()).padStart(2, "0")}`,
        closed: period.closed !== null,
        entries: own.filter((e) => e.status !== "draft").length,
        remarks: reasons.length,
      }),
      objects: objects.sort((a, b) => b.accruedRub - a.accruedRub),
    };
  }, [data]);
}

/** Справочники: состав на сегодня с периодами и ставки */
export function useGasCrew(): {
  crew: (CrewMember & { active: boolean })[];
  rates: Rate[];
} {
  const data = useGasSnapshot();
  return useMemo(() => {
    const active = new Set(
      data.brigades.flatMap((b) => crewOn(data.crew, b.id, data.today).map((m) => m.id)),
    );
    return { crew: data.crew.map((m) => ({ ...m, active: active.has(m.id) })), rates: data.rates };
  }, [data]);
}

/** Ввод времени бригадиром (ADR-061, 9): поле, занятость, кнопки и диалог бота */
export {
  BOT_BREAKS,
  botReply,
  botStep,
  editableInBot,
  initialBotState,
  recentEntries,
  shortDay,
  summaryOf,
} from "@/domain/gas-ops/bot-dialog";
export type {
  BotContext,
  BotEffect,
  BotEvent,
  BotKey,
  BotReply,
  BotState,
} from "@/domain/gas-ops/bot-dialog";
export { checkEntry, checkFlags, entryFrame } from "@/domain/gas-ops/entry-check";
import { viewBrigadeId } from "@/domain/gas-ops/pilot";
export { isAutoAccepted } from "@/domain/gas-ops/review-policy";
export { decisionLine } from "@/domain/gas-ops/autopilot";
export { lastEntryBefore, sameAsYesterday } from "@/domain/gas-ops/field";
/**
 * Подпись отправленной записи бригадира: в демонстрации запись лежит во вкладке, и «Принято
 * сервером» обещало бы то, чего нет (финальный промт, правило 3)
 */
export const SENT_LABEL = dataSource === "server" ? "Принято сервером" : "Записано";
export { parseTimeInput, rangeLabel, TIME_INPUT_TEXT } from "@/domain/gas-ops/time-input";
export { busyLine, intervalLabel } from "@/domain/gas-ops/time-slots";
/** Табель (ADR-061, 11): статус ячеек, выделение, TSV, «По людям», контрольная сумма версии */
export {
  METRIC_LABEL,
  METRIC_SHORT,
  cellRef,
  colLetter,
  inRect,
  keySelection,
  metricOrder,
  metricValue,
  moveSelection,
  peopleRows,
  peopleTotals,
  rectOf,
  selectionStats,
  statsValues,
  tabelRows,
  toTsv,
  tsvNumber,
  versionChecksum,
  visibleTabelRows,
  wholeColumn,
  wholeRow,
} from "@/domain/gas-ops/tabel";
export type {
  CellStatus,
  Metric,
  PersonRow,
  Point,
  Rect,
  Selection,
  Stats,
  TabelCell,
  TabelRow,
} from "@/domain/gas-ops/tabel";
export type { SheetProvider, SheetSyncResult } from "@/ports/sheet-sync";

/*
 * Облачная таблица (ADR-063, 1.4). Во вкладке порт — заглушка: ключ сервисного аккаунта живёт
 * только на сервере (`googleSheetSyncFromEnv`). Здесь помнится, что ушло в прошлый раз:
 * следующая отправка — только изменившиеся диапазоны и не чаще раза в минуту.
 */
export const sheetSync: SheetSyncPort = sheetSyncDemo;
let lastSheet: WeekSheet | null = null;
let lastPushAt: string | null = null;

export function sheetStatus(): string {
  return sheetStatusText({ connected: sheetSync.connected, updatedAt: lastPushAt });
}

export async function pushWeekSheet(input: {
  weekFrom: string;
  weekTo: string;
  days: readonly string[];
  rows: readonly TabelRow[];
}): Promise<SheetSyncResult> {
  const now = new Date().toISOString();
  const allowed = nextPushAt(lastPushAt, now);
  if (allowed > now)
    return {
      ok: false,
      reason: `Таблица обновлялась меньше минуты назад: следующее обновление в ${allowed.slice(11, 16)}.`,
    };
  const sheet = factReportSheet(input);
  const result = await sheetSync.push({ sheet, prev: lastSheet });
  if (result.ok) {
    lastSheet = sheet;
    lastPushAt = result.syncedAt;
  }
  return result;
}

/** Четыре типа сведений о записи, «не рассчитано» и расшифровка суммы (ADR-061, 10) */
export {
  acceptBlocker,
  costBreakdown,
  costLine,
  entryInfo,
  infoCounts,
  INFO_KIND_LABEL,
  isClean,
  manHours,
  manHoursText,
  REMARK_KIND,
  REMARK_LABEL,
  remarksOf,
} from "@/domain/gas-ops/entry-info";
export type {
  CostBreakdown,
  EntryInfo,
  InfoCounts,
  InfoKind,
  ManHours,
  Remark,
  RemarkKey,
} from "@/domain/gas-ops/entry-info";
// Путь записи в детали проверки (ADR-068)
export { trailOf } from "@/domain/gas-ops/record-trail";
export type { TrailState, TrailStep } from "@/domain/gas-ops/record-trail";

/** Разбор фразы бригадира правилом domain (ADR-049): экран бота зовёт его отсюда */
export { parseTimeMessage } from "@/domain/gas-ops/parse-time-message";
export type { ParsedTime, ParseObject } from "@/domain/gas-ops/parse-time-message";

export type {
  AnalyticRow,
  BrigadeCard,
  BusyInterval,
  DashboardMetrics,
  DataSource,
  EntryFlag,
  EntryStatus,
  EntryView,
  Estimate,
  GasActor,
  MinutesResult,
  ObjectCard,
  ReportMode,
  ReportRow,
  Role,
  TimeEntry,
  WorkObject,
};

/** Неделя отчёта и «сегодня» направления */
export function useGasWeek(): {
  today: string;
  from: string;
  to: string;
  days: string[];
  yesterday: string;
} {
  const data = useGasData();
  const index = data.week.days.indexOf(data.today);
  return {
    today: data.today,
    from: data.week.from,
    to: data.week.to,
    days: data.week.days,
    yesterday: data.week.days[index - 1] ?? data.today,
  };
}

/**
 * Подпись текущей недели данных «30.11 – 05.12.2026» (ADR-097). На рабочем контуре неделя идёт
 * по календарю, а подпись бренда взята из демо-отчёта и показывала чужие даты
 */
export function useGasPeriodLabel(): string {
  const { from, to } = useGasWeek();
  const short = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
  return `${short(from)} – ${short(to)}.${to.slice(0, 4)}`;
}

/** Кто может войти: список ролей для переключателя на экране */
export function useGasUsers(): { id: string; name: string; role: Role }[] {
  const data = useGasData();
  return data.users.map((user) => ({ id: user.id, name: user.name, role: user.role }));
}

export function useGasDashboard(): DashboardMetrics {
  const data = useGasData();
  return useMemo(() => dashboardMetrics(data), [data]);
}

export function useGasQueue(status: EntryStatus | "all"): EntryView[] {
  const data = useGasData();
  return useMemo(() => queue(data, status), [data, status]);
}

export function useGasQueueCounts(): Record<EntryStatus, number> {
  const data = useGasData();
  return useMemo(() => queueCounts(data), [data]);
}

export interface EntriesFilter {
  brigadeId?: string | undefined;
  status?: EntryStatus | undefined;
  day?: string | undefined;
  source?: DataSource | undefined;
  search?: string | undefined;
  /** Только своя бригада: так журнал видит бригадир */
  ownBrigadeOnly?: boolean | undefined;
}

/** Журнал записей с фильтрами. Сборка готова к показу: подписи и признаки уже посчитаны */
export function useGasEntries(filter: EntriesFilter): EntryView[] {
  const data = useGasData();
  const actor = useGasActor();
  return useMemo(() => {
    const text = (filter.search ?? "").trim().toLowerCase();
    return data.entries
      .filter((entry) =>
        filter.ownBrigadeOnly && actor.brigadeId ? entry.brigadeId === actor.brigadeId : true,
      )
      .filter((entry) => (filter.brigadeId ? entry.brigadeId === filter.brigadeId : true))
      .filter((entry) => (filter.status ? entry.status === filter.status : true))
      .filter((entry) => (filter.day ? entry.day === filter.day : true))
      .filter((entry) => (filter.source ? entry.source === filter.source : true))
      .map((entry) => entryView(data, entry))
      .filter((view) =>
        text
          ? [view.object?.label, view.brigade?.name, view.employee?.name, view.entry.number]
              .filter((value): value is string => !!value)
              .some((value) => value.toLowerCase().includes(text))
          : true,
      )
      .sort(
        (a, b) =>
          b.entry.day.localeCompare(a.entry.day) || a.entry.number.localeCompare(b.entry.number),
      );
  }, [data, actor, filter]);
}

export function useGasEntry(id: string | null): EntryView | null {
  const data = useGasData();
  return useMemo(() => {
    const entry = id ? data.entries.find((e) => e.id === id) : null;
    return entry ? entryView(data, entry) : null;
  }, [data, id]);
}

export function useGasBrigades(mode: "confirmed" | "all" = "confirmed"): BrigadeCard[] {
  const data = useGasData();
  return useMemo(() => brigadeCards(data, mode), [data, mode]);
}

export function useGasObjects(): ObjectCard[] {
  const data = useGasData();
  return useMemo(() => objectCards(data), [data]);
}

export function useGasEstimates(): { estimate: Estimate; object: WorkObject | null }[] {
  const data = useGasData();
  return useMemo(
    () =>
      data.estimates.map((estimate) => ({
        estimate,
        object: data.objects.find((o) => o.id === estimate.objectId) ?? null,
      })),
    [data],
  );
}

export interface EmployeeRow {
  id: string;
  name: string;
  brigadeName: string;
  isLead: boolean;
  maxId: string | null;
  entries: number;
  minutes: number;
  source: DataSource;
}

export function useGasEmployees(): EmployeeRow[] {
  const data = useGasData();
  return useMemo(
    () =>
      data.employees.map((employee) => {
        const own = data.entries.filter((e) => e.employeeId === employee.id);
        return {
          id: employee.id,
          name: employee.name,
          brigadeName: data.brigades.find((b) => b.id === employee.brigadeId)?.name ?? "—",
          isLead: employee.isLead,
          maxId: employee.maxId,
          entries: own.length,
          minutes: own.reduce((a, e) => a + e.minutes, 0),
          source: employee.source,
        };
      }),
    [data],
  );
}

/** Объекты, по которым этому человеку разрешено вводить время */
export function useGasAllowedObjects(): WorkObject[] {
  const data = useGasData();
  return useMemo(() => allowedObjects(data), [data]);
}

/** Объекты бригады «на сегодня»: первые кнопки бота (ADR-044, F4) */
export function useGasDayObjects(brigadeId: string | null, day: string): WorkObject[] {
  const data = useGasData();
  return useMemo(() => (brigadeId ? dayObjects(data, brigadeId, day) : []), [data, brigadeId, day]);
}

/** Занятые интервалы бригады за день: кнопки времени с ними недоступны (F4) */
export function useGasBusy(
  brigadeId: string | null,
  day: string,
  exceptId?: string,
): BusyInterval[] {
  const data = useGasData();
  return useMemo(
    () => (brigadeId ? busyIntervals(data, brigadeId, day, exceptId) : []),
    [data, brigadeId, day, exceptId],
  );
}

/** Записи бригады текущего человека: история в боте */
export function useGasMyEntries(): EntryView[] {
  const data = useGasData();
  return useMemo(() => myEntries(data), [data]);
}

export interface ReportData {
  rows: ReportRow[];
  analytic: AnalyticRow[];
  days: string[];
  week: { from: string; to: string };
  count: number;
}

/**
 * Отчёт недели. `entries` — записи версии закрытой недели (ADR-056, 5): файл v1 строится
 * из её копии, а не из текущих записей, поэтому после переоткрытия он не меняется
 */
export function useGasReport(mode: ReportMode, entries?: readonly TimeEntry[] | null): ReportData {
  const data = useGasData();
  return useMemo(() => {
    const base = {
      groups: data.groups,
      brigades: data.brigades,
      employees: data.employees,
      objects: data.objects,
      days: data.week.days,
      entries: entries ? [...entries] : data.entries,
      mode,
    };
    const analytic = analyticRows(base);
    return {
      rows: customerFormatRows({ ...base, frames: data.frames }),
      analytic,
      days: data.week.days,
      week: { from: data.week.from, to: data.week.to },
      // Записи недели в отчёте: по строке листа записей на каждую (ADR-099)
      count: analytic.length,
    };
  }, [data, mode, entries]);
}

/** Справочники для фильтров экранов */
export function useGasDirectory(): {
  brigades: { id: string; name: string; leadName: string | null }[];
  groups: { id: string; name: string }[];
  objects: WorkObject[];
  days: string[];
} {
  const data = useGasData();
  return {
    brigades: data.brigades.map((b) => ({
      id: b.id,
      name: b.name,
      leadName: data.employees.find((e) => e.brigadeId === b.id && e.isLead)?.name ?? null,
    })),
    groups: data.groups.map((g) => ({ id: g.id, name: g.name })),
    objects: data.objects,
    days: data.week.days,
  };
}

export function useGasAudit(): {
  id: string;
  at: string;
  actor: string;
  action: string;
  detail: string;
}[] {
  const data = useGasData();
  return data.audit;
}

/** Предварительный расчёт минут для экрана ввода: тот же домен, что считает запись */
export function previewMinutes(
  start: string,
  end: string,
  breakMinutes: string | number,
): MinutesResult {
  return effectiveMinutes({ start, end, breakMinutes });
}

export type ActionResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

/** Действия направления. Ошибка правил приходит текстом, который можно показать человеку */
export function useGasActions(): {
  signIn: (userId: string) => Promise<ActionResult<unknown>>;
  createEntry: (input: CreateEntryInput) => Promise<ActionResult<TimeEntry>>;
  updateEntry: (input: UpdateEntryInput) => Promise<ActionResult<TimeEntry>>;
  submitEntry: (id: string) => Promise<ActionResult<TimeEntry>>;
  review: (input: ReviewInput) => Promise<ActionResult<TimeEntry>>;
  /** Отменить последнее решение проверки: тост «Отменить» */
  undoReview: (id: string) => Promise<ActionResult<TimeEntry>>;
  /** Вернуть автоматически принятую запись в очередь проверки */
  undoAutoAccept: (id: string) => Promise<ActionResult<TimeEntry>>;
  setEstimate: (input: {
    objectId: string;
    amountRub: number;
    note?: string | undefined;
  }) => Promise<ActionResult<Estimate>>;
  reset: () => Promise<ActionResult<unknown>>;
  answerClarify: (input: { id: string; text: string }) => Promise<ActionResult<TimeEntry>>;
  closeWeek: (input: { accepted: Acceptance[] }) => Promise<ActionResult<PeriodVersion>>;
  reopenWeek: (input: { reason: string }) => Promise<ActionResult<PeriodVersion>>;
  setRate: (input: {
    employeeId: string | null;
    brigadeId: string;
    rubPerHour: number;
    from: string;
  }) => Promise<ActionResult<Rate>>;
  addCrewMember: (input: {
    brigadeId: string;
    name: string;
    from: string;
  }) => Promise<ActionResult<CrewMember>>;
  endCrewMember: (input: { id: string; to: string }) => Promise<ActionResult<CrewMember>>;
  setUserRole: (input: { userId: string; role: Role }) => Promise<ActionResult<User>>;
} {
  const run = useGasAction();
  const port = useGasOps();
  return {
    signIn: useCallback((userId) => run(() => port.signIn(userId)), [run, port]),
    createEntry: useCallback((input) => run(() => port.createEntry(input)), [run, port]),
    updateEntry: useCallback((input) => run(() => port.updateEntry(input)), [run, port]),
    submitEntry: useCallback((id) => run(() => port.submitEntry(id)), [run, port]),
    review: useCallback((input) => run(() => port.review(input)), [run, port]),
    undoReview: useCallback((id) => run(() => port.undoReview(id)), [run, port]),
    undoAutoAccept: useCallback((id) => run(() => port.undoAutoAccept(id)), [run, port]),
    setEstimate: useCallback((input) => run(() => port.setEstimate(input)), [run, port]),
    reset: useCallback(() => run(() => port.reset()), [run, port]),
    answerClarify: useCallback((input) => run(() => port.answerClarify(input)), [run, port]),
    closeWeek: useCallback((input) => run(() => port.closeWeek(input)), [run, port]),
    reopenWeek: useCallback((input) => run(() => port.reopenWeek(input)), [run, port]),
    setRate: useCallback((input) => run(() => port.setRate(input)), [run, port]),
    addCrewMember: useCallback((input) => run(() => port.addCrewMember(input)), [run, port]),
    endCrewMember: useCallback((input) => run(() => port.endCrewMember(input)), [run, port]),
    setUserRole: useCallback((input) => run(() => port.setUserRole(input)), [run, port]),
  };
}

/** Принято людьми сегодня: решения системы в автоматическом режиме сюда не входят */
export function useGasAcceptedToday(): number {
  const data = useGasSnapshot();
  return useMemo(
    () =>
      data.entries.filter(
        (e) =>
          e.status === "confirmed" &&
          e.reviewedBy !== AUTO_ACTOR &&
          e.reviewedAt?.slice(0, 10) === data.today,
      ).length,
    [data],
  );
}

/** Профиль выгрузки Excel и его сверка с экраном «Неделя» (ADR-056, 6) */
export function useGasExportProfile(): {
  profile: ExportProfile;
  headers: readonly string[];
  check: ProfileCheck;
} {
  const report = useGasReport("confirmed");
  const view = useGasWeekView();
  return useMemo(
    () => ({
      profile: CUSTOMER_PROFILE,
      headers: CUSTOMER_DAY_HEADERS,
      check: profileCheck({
        profile: CUSTOMER_PROFILE,
        headers: CUSTOMER_DAY_HEADERS,
        rows: report.rows,
        screenTotalRub: view.metrics.accruedRub,
      }),
    }),
    [report.rows, view.metrics.accruedRub],
  );
}

/**
 * Табель недели (ADR-061, 11): строки сетки по принятым и ждущим проверки записям, статус
 * ячеек по графику и сметам, вид «По людям»
 */
export function useGasTabel(weekFrom?: string): {
  rows: TabelRow[];
  people: PersonRow[];
  days: string[];
  week: { from: string; to: string };
  locked: boolean;
} {
  const data = useGasSnapshot();
  const nav = useTabelWeekOf(data, weekFrom);
  return useMemo(() => {
    const week = nav.week;
    const expected = expectations({
      days: week.days,
      brigades: data.brigades,
      objects: data.objects,
      schedule: data.schedule,
      assignments: data.assignments,
    });
    return {
      rows: tabelRows({
        groups: data.groups,
        brigades: data.brigades,
        employees: data.employees,
        objects: data.objects,
        days: week.days,
        entries: data.entries,
        estimates: data.estimates,
        expected,
        // Строки разделов под адресом (ADR-080): у бригадира разделы из назначений
        sections: [
          ...(data.objectSections ?? []).map((x) => ({
            objectId: x.objectId,
            key: x.key,
            label: sectionLabel(x),
          })),
          ...(data.sectionAssignments ?? [])
            .filter(
              (a) =>
                !(data.objectSections ?? []).some((x) => x.id === `${a.objectId}:${a.sectionKey}`),
            )
            .map((a) => ({ objectId: a.objectId, key: a.sectionKey, label: a.title })),
        ],
      }),
      people: peopleRows(data.entries, data.employees, week.days),
      days: week.days,
      week: { from: week.from, to: week.to },
      locked: periodState(data.periods, week.from).closed !== null,
    };
  }, [data, nav.week]);
}

function useTabelWeekOf(
  data: { week: ReportWeek; entries: readonly { day: string }[] },
  requested: string | undefined,
): WeekNav {
  const first = useMemo(() => firstEntryDay(data.entries), [data.entries]);
  return useMemo(
    () => weekNav({ current: data.week, requested, firstDay: first }),
    [data.week, requested, first],
  );
}

/**
 * Неделя табеля по адресу (ADR-099): прошлая неделя из тех же записей, стрелки назад до первой
 * записи и вперёд до текущей. Сводка выгрузки и итоговая проверка считаются по этой неделе
 */
export function useGasTabelWeek(requested?: string): WeekNav & {
  label: string;
  confirmed: number;
  unchecked: number;
  finalLeft: number;
} {
  const data = useGasSnapshot();
  const nav = useTabelWeekOf(data, requested);
  return useMemo(() => {
    const days = new Set(nav.week.days);
    const own = data.entries.filter((e) => days.has(e.day));
    return {
      ...nav,
      label: weekLabel(nav.week),
      confirmed: own.filter((e) => e.status === "confirmed").length,
      unchecked: own.filter((e) => e.status === "pending" || e.status === "clarify").length,
      finalLeft: finalCheckList(data.entries, data.finalChecks, nav.week.days).length,
    };
  }, [data, nav]);
}

/** Строка «Ждём время» табеля: подписи объекта и бригады для экрана */
export interface AwaitingTimeView {
  key: string;
  objectId: string;
  /** Для «Внести время» (ADR-097): форма бригадира открывается на этой бригаде и объекте */
  brigadeId: string;
  objectLabel: string;
  brigadeLabel: string;
  sections: string[];
}

/**
 * Назначено на неделю, а записей нет (обратная связь 03.12): строки табеля дают только
 * записи времени, поэтому ожидание показывается отдельным списком над сеткой
 */
export function useGasAwaitingTime(): AwaitingTimeView[] {
  const data = useGasSnapshot();
  return useMemo(() => {
    const expected = expectations({
      days: data.week.days,
      brigades: data.brigades,
      objects: data.objects,
      schedule: data.schedule,
      assignments: data.assignments,
    });
    return awaitingTime({
      days: data.week.days,
      entries: data.entries,
      sectionAssignments: data.sectionAssignments ?? [],
      expected,
    }).map((x) => ({
      key: `${x.brigadeId}|${x.objectId}`,
      objectId: x.objectId,
      brigadeId: x.brigadeId,
      objectLabel: data.objects.find((o) => o.id === x.objectId)?.label ?? "Объект удалён",
      brigadeLabel: data.brigades.find((b) => b.id === x.brigadeId)?.name ?? "Бригада удалена",
      sections: x.sections,
    }));
  }, [data]);
}

/** Выгрузка недели файлом: вид и версия, строки сервер считает сам (ADR-061, 11) */
export function useWeekExport(
  weekFrom?: string,
): (kind: "approved" | "draft", version?: number) => Promise<string> {
  const data = useGasSnapshot();
  const { week } = useTabelWeekOf(data, weekFrom);
  return useCallback(
    (kind, version) =>
      downloadWeekXlsx({
        kind,
        version: version ?? null,
        week: { from: week.from, to: week.to, days: week.days },
        data: {
          entries: data.entries,
          groups: data.groups,
          brigades: data.brigades,
          employees: data.employees,
          objects: data.objects,
          frames: data.frames,
          periods: data.periods,
          sections: reportSections(data.objectSections ?? []),
        },
      }),
    [data, week],
  );
}

/** «Сотрудники» (ADR-061, 12): состав бригад и люди офиса одной таблицей */
export function useGasStaff(): StaffRow[] {
  const data = useGasSnapshot();
  return useMemo(() => staffRows({ ...data, crew: data.crew ?? [] }), [data]);
}
export { inviteOf } from "@/domain/gas-ops/staff";
export type { StaffRow } from "@/domain/gas-ops/staff";

/** Понедельник текущей недели отчёта: для демо-времени и сводки руководителю (ADR-070) */
export function useGasWeekFrom(): string {
  return useGasSnapshot().week.from;
}

/** Сегодня и прошлые рабочие дни для «За какой день?» бота (ADR-102) */
export { workingDaysBack } from "@/domain/gas-ops/max-link";
