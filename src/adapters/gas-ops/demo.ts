/**
 * Демо-адаптер газового направления (ADR-043): порт поверх состояния вкладки.
 *
 * Правила проверяет адаптер, а не экран: ошибки ТЗ, п. 5.7 (некорректное время, полный дубль,
 * нет объекта) и обязательный комментарий при правке приходят оттуда же, откуда их будет
 * отдавать сервер. Пересечение и повторный выезд — признаки записи, не ошибки (ADR-061, 9).
 */
import { checkEntry, entryFrame } from "@/domain/gas-ops/entry-check";
import { effectiveMinutes, MINUTES_ERROR_TEXT } from "@/domain/gas-ops/calc";
import {
  allocateByMinutes,
  canConfirmVersion,
  confirmRule,
  latestConfirmed,
  nextVersion,
  recalcObject,
  reviseRule,
  revertRule,
  ruleFor,
  ruleFormula,
  ruleHistory,
  sameTerms,
  validateTerms,
  workCostRub,
  correctVersion,
  type CostRule,
  type EstimateVersion,
} from "@/domain/gas-ops/work-cost";
import { setBrigadeStatus } from "@/domain/gas-ops/schedule";
import {
  ACCRUAL_MODE_LABEL,
  fmtShare,
  overlapsAssignment,
  planAccrual,
  sectionForEntry,
  sectionLabel,
  splitBySections,
  type EntryAccrual,
  type SectionProgress,
} from "@/domain/gas-ops/section-accrual";
import {
  AUTO_ACTOR,
  isAutoAccepted,
  REVIEW_MODE_LABEL,
  accuracyOf,
  finalCheckList,
  modeAvailability,
  type FinalCheck,
} from "@/domain/gas-ops/review-policy";
import {
  AUTOPILOT_TARGET_PERCENT,
  DEFAULT_AUTOPILOT,
  autopilotAgreement,
  autopilotAvailability,
  decisionLine,
  fmtPercent,
} from "@/domain/gas-ops/autopilot";
import { decisionInData, retroDecision, shareOf } from "@/domain/gas-ops/autopilot-data";
import { reportEntries } from "@/domain/gas-ops/report";
import {
  ENTRY_STATUS_LABEL,
  ROLE_LABEL,
  type User,
  type AuditLog,
  type EntryStatus,
  type Estimate,
  type Review,
  type Role,
  type TimeEntry,
  type Brigade,
  type Employee,
  type WorkObject,
} from "@/domain/gas-ops/model";
import {
  directoryFingerprint,
  normName,
  planDirectoryImport,
  type DirectoryState,
} from "@/domain/gas-ops/directory-import";
import { allowedObjectIdsFor } from "@/domain/gas-ops/view";
import {
  crewOn,
  defaultHeadcount,
  frameOfPeople,
  personRows,
  type CrewMember,
  type Rate,
} from "@/domain/gas-ops/crew";
import { fieldFor } from "@/domain/gas-ops/field";
import {
  blockingReasons,
  closeReasons,
  coverage,
  expectations,
  freezeWeek,
  isDayLocked,
  periodState,
  type PeriodVersion,
} from "@/domain/gas-ops/week";
import {
  GasOpsError,
  type CostRuleChange,
  type CreateEntryInput,
  type GasOpsPort,
  type GasOpsSnapshot,
  type ReportIssue,
  type ReviewInput,
  type UpdateEntryInput,
} from "@/ports/gas-ops";
import {
  changedSections,
  duplicateOf,
  fileStatusOf,
  matchObject,
  objectSectionsOf,
  objectTaken,
  type EstimateFile,
  type IntakeOutcome,
  type PressureMode,
} from "@/domain/gas-ops/estimate-intake";
import { addressKey } from "@/domain/gas-ops/estimate-header";
import type { ParsedWorkbook } from "@/domain/gas-ops/estimate-labels";
import {
  clearWorkingData,
  countsPhrase,
  ESTIMATE_BLOCK_TEXT,
  estimateRemovalBlock,
  brigadeEntryCount,
  lockedObjectDays,
  removeBrigade,
  removeEstimate,
  removeObject,
  removeTestEntries,
} from "@/domain/gas-ops/cleanup";
import { resetState } from "./state";
import { demoStore, retrying, type GasStore } from "./store";

const done = <T>(value: T) => Promise.resolve(value);

/*
 * Поля решения проверки, по которым его можно отменить: решение помнит, что было до него.
 * Подписи человеческие, потому что те же изменения показывает история записи.
 */
const STATUS_FIELD = "Статус";
const AMOUNT_FIELD = "Сумма начисления";
const COMMENT_FIELD = "Комментарий";
/** Доля выполнения раздела в истории решения (ADR-078) */
const SHARE_FIELD = "Доля раздела";

function statusOfLabel(label: string): EntryStatus | null {
  const found = (Object.keys(ENTRY_STATUS_LABEL) as EntryStatus[]).find(
    (key) => ENTRY_STATUS_LABEL[key] === label,
  );
  return found ?? null;
}

function nextNumber(snapshot: GasOpsSnapshot): string {
  const max = snapshot.entries.reduce((a, e) => {
    const n = Number(e.number.replace(/\D/g, ""));
    return Number.isFinite(n) ? Math.max(a, n) : a;
  }, 0);
  return `ГЗ-${String(max + 1).padStart(5, "0")}`;
}

/** ISO-дата накануне: новая ставка или переход в другую бригаду закрывает прежнюю */
function dayBefore(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Что справочник знает для плана импорта (F3) */
function directoryState(s: GasOpsSnapshot): DirectoryState {
  return {
    brigades: s.brigades.map((b) => ({
      id: b.id,
      name: b.name,
      phone: b.phone ?? null,
      leadName: s.employees.find((e) => e.brigadeId === b.id && e.isLead)?.name ?? null,
    })),
    crew: s.crew,
    rates: s.rates,
  };
}

function newId(prefix: string): string {
  // Время плюс случайная часть: в демонстрации этого достаточно, на сервере будет uuid
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Сейчас по часам направления, а не по часам устройства: демонстрация живёт в своей неделе */
function nowOf(snapshot: GasOpsSnapshot): string {
  const device = new Date();
  const time = `${String(device.getHours()).padStart(2, "0")}:${String(device.getMinutes()).padStart(2, "0")}`;
  return `${snapshot.today}T${time}:00`;
}

function audit(snapshot: GasOpsSnapshot, entry: Omit<AuditLog, "id" | "at">): AuditLog {
  return { id: newId("aud"), at: nowOf(snapshot), ...entry };
}

function mustFind(snapshot: GasOpsSnapshot, id: string): TimeEntry {
  const entry = snapshot.entries.find((e) => e.id === id);
  if (!entry) throw new GasOpsError("not-found", "Запись не найдена. Обновите экран.");
  return entry;
}

/** Начисление по доле раздела включено (ADR-078): по умолчанию да */
function shareMode(snapshot: GasOpsSnapshot): boolean {
  return (snapshot.reviewSettings.accrualMode ?? "share") === "share";
}

/**
 * Раздел записи (ADR-078). У бригадира — по назначениям: один подставляется сам, из нескольких
 * выбирают, чужой раздел — отказ. Менеджер может указать любой раздел объекта из сметы.
 * Записывает ключ в черновик
 */
function mustSection(snapshot: GasOpsSnapshot, draft: TimeEntry, foreman: boolean): void {
  const assignments = snapshot.sectionAssignments ?? [];
  const requested = draft.sectionKey ?? null;
  if (!foreman && requested) {
    const known = (snapshot.objectSections ?? []).some(
      (s) => s.objectId === draft.objectId && s.key === requested && !s.removed,
    );
    if (!known) throw new GasOpsError("no-section", "Такого раздела нет в смете объекта.");
    return;
  }
  const picked = sectionForEntry(assignments, {
    brigadeId: draft.brigadeId,
    day: draft.day,
    objectId: draft.objectId,
    sectionKey: requested,
  });
  if (!picked.ok) throw new GasOpsError("section-required", picked.reason);
  draft.sectionKey = picked.sectionKey;
}

/**
 * Начисление записи по доле раздела при подтверждении (ADR-078). null — запись без раздела
 * или режим «по времени»: сумма по старому правилу. Отказ правила — ошибка порта
 */
function accrualOf(
  snapshot: GasOpsSnapshot,
  entry: TimeEntry,
  decision: ReviewInput["accrual"],
): { accrual: EntryAccrual; amountRub: number; progress: SectionProgress | null } | null {
  if (!shareMode(snapshot) || !entry.sectionKey) return null;
  const section = (snapshot.objectSections ?? []).find(
    (s) => s.objectId === entry.objectId && s.key === entry.sectionKey,
  );
  if (!section)
    throw new GasOpsError(
      "no-section",
      "Раздела записи нет в смете объекта: прикрепите смету или выберите раздел.",
    );
  const plan = planAccrual({
    section,
    entries: snapshot.entries,
    progress: snapshot.sectionProgress ?? [],
    objectId: entry.objectId,
    sectionKey: entry.sectionKey,
    batch: [entry],
    decision: decision ?? { kind: "share" },
  });
  if (!plan.ok) throw new GasOpsError("accrual", plan.reason);
  const part = plan.perEntry.get(entry.id) ?? { smrRub: 0, pressureRub: 0 };
  const accrual: EntryAccrual = {
    sectionKey: entry.sectionKey,
    mode: plan.kind === "manual" ? "manual" : "share",
    fromBp: plan.fromBp,
    toBp: plan.toBp,
    suggestedBp: plan.suggestedBp,
    smrRub: part.smrRub,
    pressureRub: part.pressureRub,
    reason: plan.reason,
  };
  const progress: SectionProgress | null =
    plan.toBp === plan.fromBp && plan.totalRub === 0 && plan.kind !== "manual"
      ? null
      : {
          id: newId("prg"),
          objectId: entry.objectId,
          sectionKey: entry.sectionKey,
          fromBp: plan.fromBp,
          toBp: plan.toBp,
          kind: plan.kind,
          entryIds: [entry.id],
          accruedRub: plan.totalRub,
          reason: plan.reason,
          by: snapshot.actorId,
          at: nowOf(snapshot),
        };
  return { accrual, amountRub: part.smrRub + part.pressureRub, progress };
}

/** Правила, общие для создания и правки: объект, права бригады, полный дубль */
function validate(
  snapshot: GasOpsSnapshot,
  draft: TimeEntry,
  options: { allowDuplicate?: boolean } = {},
): void {
  const object = snapshot.objects.find((o) => o.id === draft.objectId);
  if (!object) {
    throw new GasOpsError("no-object", "Объект не выбран или больше не доступен.");
  }

  const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
  mustSection(snapshot, draft, actor?.role === "foreman");
  const allowed = actor ? allowedObjectIdsFor(snapshot, actor) : "all";
  if (allowed !== "all" && !allowed.has(draft.objectId)) {
    throw new GasOpsError(
      "not-allowed",
      "Этот объект не закреплён за вашей бригадой. Обратитесь к менеджеру.",
    );
  }

  // Пересечение и повторный выезд — признаки для менеджера, а не запрет (ADR-061, 9).
  // Отказ только при полном совпадении: тот же объект, день и интервал
  if (options.allowDuplicate) return;
  const { twin } = checkEntry(snapshot.entries, {
    id: draft.id,
    brigadeId: draft.brigadeId,
    objectId: draft.objectId,
    day: draft.day,
    start: draft.startMinutes,
    end: draft.endMinutes,
  });
  if (twin) {
    throw new GasOpsError(
      "duplicate",
      `Такая запись уже есть: ${twin.number}, ${entryFrame(twin)}. Откройте её, чтобы исправить.`,
    );
  }
}

/**
 * Отправленная запись в режиме проверки (ADR-053, 5; ADR-070): решение автопилота считается
 * в любом режиме и пишется в запись. «auto» подтверждает её сразу от имени системы; в режиме
 * «Проверять всё» решение только тень для счётчика совпадения. Сумму автопилот не придумывает:
 * она берётся из подтверждённой человеком сметы, без неё запись идёт в очередь.
 */
function routed(snapshot: GasOpsSnapshot, draft: TimeEntry): TimeEntry {
  if (draft.status !== "pending") return draft;
  const { decision, candidate } = decisionInData({
    data: snapshot,
    entry: draft,
    mode: snapshot.reviewSettings.mode,
    samplePercent: snapshot.reviewSettings.samplePercent,
    at: nowOf(snapshot),
  });
  if (decision.route === "queue") return { ...draft, autoDecision: decision };
  // Доля выполнения раздела и начисление решает человек (ADR-078): автопилот такую запись
  // не подтверждает, она ждёт Оксану с предложенной долей
  if (shareMode(snapshot) && draft.sectionKey)
    return { ...draft, autoDecision: { ...decision, route: "queue" } };
  return {
    ...draft,
    status: "confirmed",
    amountRub: candidate.amountRub,
    reviewedBy: AUTO_ACTOR,
    reviewedAt: nowOf(snapshot),
    autoDecision: decision,
  };
}

/**
 * Новая стоимость объекта: пересчёт неподтверждённых записей и пометка сданных отчётов.
 * Подтверждённые записи и выданные отчёты молча не меняются.
 */
function applyCost(
  s: GasOpsSnapshot,
  objectId: string,
  amountRub: number,
  reason: string,
): {
  snapshot: GasOpsSnapshot;
  changed: number;
  stale: number;
  waiting: number;
  locked: number;
  kept: number;
} {
  // Стоимость делится по разделам (ADR-085): записи начисляет доля раздела, а не минуты
  // всей сметы. Иначе подтверждённая запись без раздела получила бы долю поверх разделов
  const recalc = splitBySections(s, objectId)
    ? { entries: s.entries, changed: [], waiting: 0, locked: 0, confirmedMismatch: [] }
    : recalcObject(s.entries, objectId, amountRub, (day) => isDayLocked(s.periods, day));
  let stale = 0;
  const reportIssues = s.reportIssues.map((r) => {
    if (r.stale || !r.objectIds.includes(objectId)) return r;
    stale++;
    return { ...r, stale: true, staleReason: reason };
  });
  return {
    snapshot: { ...s, entries: recalc.entries, reportIssues },
    changed: recalc.changed.length,
    stale,
    waiting: recalc.waiting,
    locked: recalc.locked,
    kept: recalc.confirmedMismatch.length,
  };
}

/**
 * Смена правила (F2): поставить правило уровня и пересчитать стоимость объектов, у которых
 * оно действует и есть подтверждённая смета. Ручная стоимость не трогается. Нет строки
 * правила в смете — стоимость объекта не меняется, объект считается в `missingObjects`
 */
function applyRuleChange(
  s: GasOpsSnapshot,
  objectId: string | null,
  rule: CostRule | null,
  reason: string,
): { snapshot: GasOpsSnapshot; change: CostRuleChange } {
  const costRules = [
    ...s.costRules.filter((r) => r.objectId !== objectId),
    ...(rule ? [rule] : []),
  ];
  let next: GasOpsSnapshot = { ...s, costRules };
  const change: CostRuleChange = {
    rule,
    changedObjects: 0,
    changedEntries: 0,
    missingObjects: 0,
    staleReports: 0,
  };
  for (const estimate of s.estimates) {
    if (estimate.origin !== "estimate" || estimate.status !== "confirmed") continue;
    const target = estimate.objectId;
    // Правило компании меняет объекты без своего; правило объекта — только его
    if (objectId === null ? costRules.some((r) => r.objectId === target) : target !== objectId)
      continue;
    const version = latestConfirmed(target, next.estimateVersions);
    if (!version) continue;
    const objectRule = ruleFor(target, costRules);
    const amountRub = workCostRub(version, objectRule);
    if (amountRub === null) {
      change.missingObjects++;
      continue;
    }
    if (amountRub === estimate.amountRub) continue;
    change.changedObjects++;
    next = {
      ...next,
      estimates: next.estimates.map((e) =>
        e.id === estimate.id
          ? {
              ...e,
              amountRub,
              note: `${ruleFormula(objectRule.terms)}${objectRule.status === "needs-agreement" ? " (правило требует согласования)" : ""}`,
            }
          : e,
      ),
    };
    const applied = applyCost(next, target, amountRub, reason);
    next = applied.snapshot;
    change.changedEntries += applied.changed;
    change.staleReports += applied.stale;
  }
  return { snapshot: next, change };
}

/** Версия сметы из разбора файла (ADR-053, ADR-077) */
function versionOf(
  snapshot: GasOpsSnapshot,
  parsed: ParsedWorkbook,
  fileName: string,
  objectId: string | null,
  fileId: string | null,
): EstimateVersion {
  return {
    id: newId("esv"),
    objectId,
    version: nextVersion(objectId, snapshot.estimateVersions),
    fileName,
    sheet: parsed.sheet,
    uploadedAt: nowOf(snapshot),
    uploadedBy: snapshot.actorId,
    format: parsed.format,
    parseStatus: parsed.status,
    totals: parsed.totals,
    vatRate: parsed.vatRate,
    laborHours: parsed.laborHours,
    sections: parsed.sections,
    extras: parsed.extras ?? [],
    issues: parsed.issues,
    issuesReviewedBy: null,
    confirmedBy: null,
    confirmedAt: null,
    ...(parsed.header ? { header: parsed.header } : {}),
    ...(fileId ? { fileId } : {}),
  };
}

/** Разделы объекта из версии: прежние строки объекта сохраняют ключ, убранные помечаются */
function withSections(
  s: GasOpsSnapshot,
  objectId: string,
  version: EstimateVersion,
  mode: PressureMode = "payroll",
): GasOpsSnapshot {
  const previous = s.objectSections ?? [];
  const next = objectSectionsOf(objectId, version.id, version.sections, previous, mode);
  return {
    ...s,
    objectSections: [...previous.filter((x) => x.objectId !== objectId), ...next],
  };
}

/**
 * Последняя версия объекта, к которому смета относится по номеру: новый файл того же КП —
 * новая версия, а не новый объект (ADR-077)
 */
function knownObjectOf(snapshot: GasOpsSnapshot, parsed: ParsedWorkbook): string | null {
  const match = matchObject(parsed.header, snapshot.objects);
  if (match.kind !== "attach" || match.by !== "number") return null;
  return snapshot.estimateVersions.some((v) => v.objectId === match.objectId)
    ? match.objectId
    : null;
}

function mustVersion(snapshot: GasOpsSnapshot, id: string): EstimateVersion {
  const v = snapshot.estimateVersions.find((x) => x.id === id);
  if (!v) throw new GasOpsError("not-found", "Смета не найдена. Обновите экран.");
  return v;
}

/**
 * Роли модулей снабжения и ИД (ADR-057, ADR-058) в учёт времени не входят: ни записей, ни
 * проверки, ни сумм. Правила ниже раньше перечисляли запреты («кроме бригадира»), и новые
 * роли проходили их молча — список разрешённых закрывает это (S8, аудит прав)
 */
const TIME_ROLES: readonly Role[] = ["admin", "manager", "foreman", "director"];

function mustTimeRole(snapshot: GasOpsSnapshot): void {
  const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
  if (!actor || !TIME_ROLES.includes(actor.role)) {
    throw new GasOpsError("not-allowed", "Учёт времени ведут бригадир, менеджер и руководитель.");
  }
}

function mustManager(snapshot: GasOpsSnapshot, message: string): void {
  const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
  if (!actor || (actor.role !== "manager" && actor.role !== "admin")) {
    throw new GasOpsError("not-allowed", message);
  }
}

/** Операции версий смет доступны руководителю; остальные права менеджера не меняются. */
function mustEstimateEditor(snapshot: GasOpsSnapshot): void {
  const role = snapshot.users.find((u) => u.id === snapshot.actorId)?.role;
  if (role !== "manager" && role !== "admin" && role !== "director") {
    throw new GasOpsError(
      "not-allowed",
      "Сметы загружает и подтверждает менеджер или руководитель.",
    );
  }
}

/** Закрытая неделя не меняется (инвариант 1.4, 3): правка, решение и новая запись отклоняются */
function mustBeOpen(snapshot: GasOpsSnapshot, ...days: string[]): void {
  if (days.some((day) => isDayLocked(snapshot.periods, day))) {
    throw new GasOpsError(
      "period-closed",
      "Неделя закрыта. Изменения возможны только после переоткрытия с причиной.",
    );
  }
}

/** Закрывает и переоткрывает неделю руководитель или администратор */
function mustDirector(snapshot: GasOpsSnapshot, message: string): void {
  const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
  if (!actor || (actor.role !== "director" && actor.role !== "admin")) {
    throw new GasOpsError("not-allowed", message);
  }
}

/** Причины недели по текущему снимку: те же, что видит экран «Неделя» */
export function weekReasons(snapshot: GasOpsSnapshot) {
  const expected = expectations({
    days: snapshot.week.days,
    brigades: snapshot.brigades,
    objects: snapshot.objects,
    schedule: snapshot.schedule,
    assignments: snapshot.assignments,
  });
  const { missing } = coverage(expected, snapshot.entries);
  return closeReasons({
    days: snapshot.week.days,
    entries: snapshot.entries,
    estimates: snapshot.estimates,
    objects: snapshot.objects,
    brigades: snapshot.brigades,
    crew: snapshot.crew,
    finalChecks: snapshot.finalChecks,
    missing,
  });
}

export function createGasOpsDemo(
  store: GasStore = demoStore,
  /** Сброс к исходному набору есть только у вкладки: базу так не очищают */
  reset: (() => GasOpsSnapshot) | null = resetState,
): GasOpsPort {
  return {
    snapshot: async () => done(await store.read()),

    signIn: async (userId) =>
      done(
        await store.update((s) => {
          const user = s.users.find((u) => u.id === userId);
          if (!user) throw new GasOpsError("not-found", "Такой роли нет.");
          return { ...s, actorId: user.id };
        }),
      ),

    createEntry: async (input: CreateEntryInput) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      // Повтор отправки с тем же ключом: та же запись, дубля нет (инвариант 1.4, 4)
      const key = input.clientKey?.trim() || null;
      const repeated = key ? snapshot.entries.find((e) => e.clientKey === key) : undefined;
      if (repeated) return done(repeated);
      mustBeOpen(snapshot, input.day);

      const people = input.people?.length ? personRows(input.people) : null;
      if (people && !people.ok) {
        throw new GasOpsError("bad-time", `Строка ${people.index + 1}: ${people.message}`);
      }
      const frame = people?.ok ? frameOfPeople(people.people) : null;
      const minutes = frame
        ? ({ ok: true, ...frame } as const)
        : effectiveMinutes({
            start: input.start,
            end: input.end,
            breakMinutes: input.breakMinutes,
          });
      if (!minutes.ok) throw new GasOpsError("bad-time", MINUTES_ERROR_TEXT[minutes.error]);
      if (input.headcount !== undefined && input.headcount !== null && input.headcount < 1) {
        throw new GasOpsError("bad-time", "В записи должен быть хотя бы один человек.");
      }
      const actorRole = snapshot.users.find((u) => u.id === snapshot.actorId)?.role;
      // Тестовая запись для показа (ADR-100): бригадир так не вносит, его записи настоящие
      if (input.isTest && actorRole !== "manager" && actorRole !== "admin") {
        throw new GasOpsError("not-allowed", "Тестовые записи вносит менеджер или администратор.");
      }

      const draft: TimeEntry = {
        id: newId("en"),
        number: nextNumber(snapshot),
        day: input.day,
        brigadeId: input.brigadeId,
        employeeId: input.employeeId,
        objectId: input.objectId,
        startMinutes: minutes.startMinutes,
        endMinutes: minutes.endMinutes,
        breakMinutes: minutes.breakMinutes,
        minutes: minutes.minutes,
        amountRub: null,
        status: input.submit ? "pending" : "draft",
        createdBy: snapshot.actorId,
        createdAt: nowOf(snapshot),
        reviewedBy: null,
        reviewedAt: null,
        comment: null,
        source: "mock",
        headcount: people?.ok
          ? people.people.length
          : input.headcount === undefined
            ? defaultHeadcount(snapshot.crew, input.brigadeId, input.day)
            : input.headcount,
        people: people?.ok ? people.people : null,
        clientKey: key,
        channel: input.channel ?? (actorRole === "foreman" ? "web" : "manager"),
        note: input.note?.trim() || null,
        sectionKey: input.sectionKey ?? null,
        ...(input.isTest ? { isTest: true } : {}),
      };
      validate(snapshot, draft);
      const placed = routed(snapshot, draft);

      const next = await store.update(
        (s) => ({
          ...s,
          entries: [...s.entries, placed],
          audit: [
            audit(s, {
              actor: s.actorId,
              action:
                placed.reviewedBy === AUTO_ACTOR
                  ? "entry.auto-confirm"
                  : input.submit
                    ? "entry.submit"
                    : "entry.draft",
              entityId: draft.id,
              detail: `${draft.number}: ${draft.minutes} мин, ${
                s.objects.find((o) => o.id === draft.objectId)?.label ?? draft.objectId
              }${placed.autoDecision ? `. ${decisionLine(placed.autoDecision)}` : ""}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.entries.find((e) => e.id === draft.id)!);
    },

    updateEntry: async (input: UpdateEntryInput) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      const entry = mustFind(snapshot, input.id);
      const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
      mustBeOpen(snapshot, entry.day, input.day ?? entry.day);

      /*
       * Бригадир правит только до проверки (ТЗ, п. 4; ADR-044, F4): черновик, запись, которая
       * ещё ждёт проверки, и запись, возвращённую на уточнение. После решения правит менеджер.
       */
      if (
        actor?.role === "foreman" &&
        entry.status !== "draft" &&
        entry.status !== "pending" &&
        entry.status !== "clarify"
      ) {
        throw new GasOpsError(
          "already-reviewed",
          "Запись уже проверена. Исправления вносит менеджер.",
        );
      }
      // Правка проверяющим идёт в журнал, поэтому причина обязательна
      if (actor?.role !== "foreman" && !input.comment?.trim()) {
        throw new GasOpsError("comment-required", "Укажите, что и почему исправлено.");
      }

      const start = input.start ?? entry.startMinutes;
      const end = input.end ?? entry.endMinutes;
      const breaks = input.breakMinutes ?? entry.breakMinutes;
      if (start === null || end === null) {
        throw new GasOpsError(
          "bad-time",
          "У записи из выгрузки нет начала и окончания смены: правьте минуты в журнале.",
        );
      }
      const minutes = effectiveMinutes({ start, end, breakMinutes: breaks });
      if (!minutes.ok) throw new GasOpsError("bad-time", MINUTES_ERROR_TEXT[minutes.error]);

      const changes: Review["changes"] = [];
      const draft: TimeEntry = {
        ...entry,
        day: input.day ?? entry.day,
        objectId: input.objectId ?? entry.objectId,
        startMinutes: minutes.startMinutes,
        endMinutes: minutes.endMinutes,
        breakMinutes: minutes.breakMinutes,
        minutes: minutes.minutes,
        headcount: input.headcount === undefined ? (entry.headcount ?? null) : input.headcount,
        sectionKey:
          input.sectionKey === undefined
            ? input.objectId !== undefined && input.objectId !== entry.objectId
              ? null
              : (entry.sectionKey ?? null)
            : input.sectionKey,
        // Правка рамки или состава отменяет строки людей: дальше запись считается целиком
        people:
          input.start !== undefined || input.end !== undefined || input.headcount !== undefined
            ? null
            : (entry.people ?? null),
      };
      if ((draft.headcount ?? null) !== (entry.headcount ?? null))
        changes.push({
          field: "Состав",
          from: entry.headcount == null ? "не указан" : `${entry.headcount} чел.`,
          to: draft.headcount == null ? "не указан" : `${draft.headcount} чел.`,
        });
      if (draft.minutes !== entry.minutes)
        changes.push({ field: "Минуты", from: String(entry.minutes), to: String(draft.minutes) });
      if (draft.objectId !== entry.objectId)
        changes.push({
          field: "Объект",
          from: snapshot.objects.find((o) => o.id === entry.objectId)?.label ?? entry.objectId,
          to: snapshot.objects.find((o) => o.id === draft.objectId)?.label ?? draft.objectId,
        });
      if (draft.day !== entry.day) changes.push({ field: "Дата", from: entry.day, to: draft.day });

      validate(snapshot, draft);
      if ((draft.sectionKey ?? null) !== (entry.sectionKey ?? null))
        changes.push({
          field: "Раздел",
          from: entry.sectionKey ?? "не указан",
          to: draft.sectionKey ?? "не указан",
        });

      const review: Review | null =
        actor?.role === "foreman"
          ? null
          : {
              id: newId("rev"),
              entryId: entry.id,
              action: "correct",
              actor: snapshot.actorId,
              at: nowOf(snapshot),
              comment: input.comment?.trim() ?? null,
              changes,
            };

      const next = await store.update(
        (s) => ({
          ...s,
          entries: s.entries.map((e) => (e.id === draft.id ? draft : e)),
          reviews: review ? [review, ...s.reviews] : s.reviews,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "entry.correct",
              entityId: draft.id,
              detail:
                changes.map((c) => `${c.field}: ${c.from} → ${c.to}`).join("; ") || "без изменений",
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.entries.find((e) => e.id === draft.id)!);
    },

    submitEntry: async (id) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      const entry = mustFind(snapshot, id);
      mustBeOpen(snapshot, entry.day);
      if (entry.status === "confirmed") {
        throw new GasOpsError("already-reviewed", "Запись уже подтверждена.");
      }
      const draft: TimeEntry = { ...entry, status: "pending", comment: null };
      validate(snapshot, draft);
      const placed = routed(snapshot, draft);
      const auto = placed.reviewedBy === AUTO_ACTOR;
      const next = await store.update(
        (s) => ({
          ...s,
          entries: s.entries.map((e) => (e.id === id ? placed : e)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: auto ? "entry.auto-confirm" : "entry.submit",
              entityId: id,
              detail: auto
                ? `${entry.number}: ${placed.autoDecision ? decisionLine(placed.autoDecision) : "принята автоматически"}, режим «${REVIEW_MODE_LABEL[s.reviewSettings.mode]}»`
                : `${entry.number} отправлена на проверку${placed.autoDecision ? `. ${decisionLine(placed.autoDecision)}` : ""}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.entries.find((e) => e.id === id)!);
    },

    review: async (input: ReviewInput) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      const entry = mustFind(snapshot, input.id);
      const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
      if (actor?.role === "foreman") {
        throw new GasOpsError("not-allowed", "Проверку ведёт менеджер.");
      }
      mustBeOpen(snapshot, entry.day);
      /*
       * Повторное «Принять» по уже принятой записи (двойное нажатие, второй менеджер, повтор
       * запроса после обрыва связи) не пересчитывает начисление: иначе доля раздела уже учла
       * эту запись, шаг выходил нулевым и затирал её начисление, а остаток раздела рос (П6).
       * Изменить долю принятой записи можно отменой решения или правкой с причиной
       */
      if (input.action === "confirm" && entry.status === "confirmed") {
        throw new GasOpsError("already-reviewed", "Запись уже принята. Обновите экран.");
      }
      if (input.action !== "confirm" && !input.comment?.trim()) {
        throw new GasOpsError(
          "comment-required",
          input.action === "reject" ? "Укажите причину отклонения." : "Напишите, что уточнить.",
        );
      }

      // Ноль минут не попадёт в выработку: такую запись исправляют или отклоняют (ADR-061, 10)
      if (input.action === "confirm" && entry.minutes === 0) {
        throw new GasOpsError(
          "bad-time",
          "Запись с нулём минут принять нельзя: исправьте время или отклоните.",
        );
      }

      const status =
        input.action === "confirm"
          ? "confirmed"
          : input.action === "reject"
            ? "rejected"
            : "clarify";
      // По доле раздела (ADR-078): Оксана принимает предложенную долю или меняет её
      const share = status === "confirmed" ? accrualOf(snapshot, entry, input.accrual) : null;
      // Иначе сумма — доля подтверждённой стоимости объекта по минутам (ADR-053, 3)
      const amountRub = share
        ? share.amountRub
        : status === "confirmed"
          ? (entry.amountRub ?? shareOf(snapshot, entry))
          : entry.amountRub;

      const draft: TimeEntry = {
        ...entry,
        status,
        amountRub,
        ...(share ? { accrual: share.accrual } : {}),
        reviewedBy: snapshot.actorId,
        reviewedAt: nowOf(snapshot),
        comment: input.comment?.trim() ?? null,
      };
      const changes: Review["changes"] = [
        {
          field: STATUS_FIELD,
          from: ENTRY_STATUS_LABEL[entry.status],
          to: ENTRY_STATUS_LABEL[status],
        },
      ];
      if (amountRub !== entry.amountRub)
        changes.push({
          field: AMOUNT_FIELD,
          from: entry.amountRub === null ? "нет" : String(entry.amountRub),
          to: amountRub === null ? "нет" : String(amountRub),
        });
      if (entry.comment && entry.comment !== draft.comment)
        changes.push({ field: COMMENT_FIELD, from: entry.comment, to: draft.comment ?? "" });
      if (share)
        changes.push({
          field: SHARE_FIELD,
          from: fmtShare(share.accrual.fromBp),
          to: fmtShare(share.accrual.toBp),
        });
      const review: Review = {
        id: newId("rev"),
        entryId: entry.id,
        action: input.action,
        actor: snapshot.actorId,
        at: nowOf(snapshot),
        comment: input.comment?.trim() ?? null,
        changes,
      };

      const next = await store.update(
        (s) => ({
          ...s,
          entries: s.entries.map((e) => (e.id === draft.id ? draft : e)),
          reviews: [review, ...s.reviews],
          sectionProgress: share?.progress
            ? [...(s.sectionProgress ?? []), share.progress]
            : (s.sectionProgress ?? []),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: `entry.${input.action}`,
              entityId: draft.id,
              detail: `${entry.number}: ${input.comment?.trim() ?? "без комментария"}${
                share
                  ? `. Раздел ${share.accrual.sectionKey}: доля ${fmtShare(share.accrual.fromBp)} → ${fmtShare(share.accrual.toBp)}, начислено ${share.amountRub} ₽`
                  : ""
              }`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.entries.find((e) => e.id === draft.id)!);
    },

    undoReview: async (id) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      const entry = mustFind(snapshot, id);
      const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
      if (actor?.role === "foreman") {
        throw new GasOpsError("not-allowed", "Проверку ведёт менеджер.");
      }
      mustBeOpen(snapshot, entry.day);
      // Решения лежат от нового к старому: первое по записи и есть последнее
      const last = snapshot.reviews.find((r) => r.entryId === id);
      const statusChange = last?.changes.find((c) => c.field === STATUS_FIELD);
      const before = statusChange ? statusOfLabel(statusChange.from) : null;
      const after = statusChange ? statusOfLabel(statusChange.to) : null;
      if (!last || last.action === "correct" || !before || after !== entry.status) {
        throw new GasOpsError("nothing-to-undo", "Отменять нечего: запись уже изменилась.");
      }

      // Начисление по доле (ADR-078) отменяется, только пока доля раздела не менялась после
      const shareChange = last.changes.find((c) => c.field === SHARE_FIELD);
      const progressOfSection = (snapshot.sectionProgress ?? []).filter(
        (p) => p.objectId === entry.objectId && p.sectionKey === entry.sectionKey,
      );
      const lastStep = progressOfSection.at(-1);
      const ownStep = lastStep?.entryIds.includes(id) ? lastStep : null;
      if (shareChange && !ownStep && progressOfSection.some((p) => p.entryIds.includes(id))) {
        throw new GasOpsError(
          "nothing-to-undo",
          "Доля раздела уже изменилась следующими записями: отменить нельзя.",
        );
      }
      const amountChange = last.changes.find((c) => c.field === AMOUNT_FIELD);
      const commentChange = last.changes.find((c) => c.field === COMMENT_FIELD);
      const earlier = snapshot.reviews.find((r) => r.entryId === id && r.id !== last.id);
      const restored: TimeEntry = {
        ...entry,
        status: before,
        amountRub: amountChange
          ? amountChange.from === "нет"
            ? null
            : Number(amountChange.from)
          : entry.amountRub,
        reviewedBy: earlier?.actor ?? null,
        reviewedAt: earlier?.at ?? null,
        comment: commentChange ? commentChange.from : null,
        ...(shareChange ? { accrual: null } : {}),
      };

      const next = await store.update(
        (s) => ({
          ...s,
          entries: s.entries.map((e) => (e.id === id ? restored : e)),
          reviews: s.reviews.filter((r) => r.id !== last.id),
          sectionProgress: ownStep
            ? (s.sectionProgress ?? []).filter((p) => p.id !== ownStep.id)
            : (s.sectionProgress ?? []),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "entry.undo",
              entityId: id,
              detail: `${entry.number}: отменено «${ENTRY_STATUS_LABEL[entry.status]}», снова «${ENTRY_STATUS_LABEL[before]}»`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.entries.find((e) => e.id === id)!);
    },

    undoAutoAccept: async (id) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      const entry = mustFind(snapshot, id);
      const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
      if (actor?.role === "foreman") {
        throw new GasOpsError("not-allowed", "Проверку ведёт менеджер.");
      }
      mustBeOpen(snapshot, entry.day);
      if (!isAutoAccepted(entry)) {
        throw new GasOpsError(
          "nothing-to-undo",
          "Запись принята не автоматически: отменять нечего.",
        );
      }
      const back: TimeEntry = { ...entry, status: "pending", reviewedBy: null, reviewedAt: null };
      const next = await store.update(
        (s) => ({
          ...s,
          entries: s.entries.map((e) => (e.id === id ? back : e)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "entry.auto.undo",
              entityId: id,
              detail: `${entry.number}: автоматический приём отменён, запись снова в очереди проверки`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.entries.find((e) => e.id === id)!);
    },

    setEstimate: async (input) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
      if (actor?.role === "foreman") {
        throw new GasOpsError("not-allowed", "Суммы вносит менеджер, бригадир их не видит.");
      }
      const object = snapshot.objects.find((o) => o.id === input.objectId);
      if (!object) throw new GasOpsError("no-object", "Объект не найден.");

      const existing = snapshot.estimates.find((e) => e.objectId === input.objectId);
      const estimate: Estimate = {
        id: existing?.id ?? newId("est"),
        objectId: input.objectId,
        version: (existing?.version ?? 0) + 1,
        amountRub: Math.round(input.amountRub),
        status: "confirmed",
        origin: "manual",
        confirmedBy: snapshot.actorId,
        confirmedAt: nowOf(snapshot),
        note: input.note ?? "Ручной ввод суммы по объекту без сметы",
        source: "mock",
      };
      const next = await store.update((s) => {
        const applied = applyCost(
          {
            ...s,
            estimates: [...s.estimates.filter((e) => e.objectId !== input.objectId), estimate],
          },
          input.objectId,
          estimate.amountRub,
          `Стоимость объекта введена вручную: ${estimate.amountRub} ₽`,
        );
        return {
          ...applied.snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.confirm",
              entityId: estimate.id,
              detail: `${object.label}: ${estimate.amountRub} ₽, версия ${estimate.version}, вручную`,
            }),
            ...s.audit,
          ],
        };
      }, snapshot);
      return done(next.estimates.find((e) => e.id === estimate.id)!);
    },

    addEstimateVersion: async (input) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const { parsed } = input;
      const version: EstimateVersion = {
        id: newId("esv"),
        objectId: input.objectId,
        version: nextVersion(input.objectId, snapshot.estimateVersions),
        fileName: input.fileName,
        sheet: parsed.sheet,
        uploadedAt: nowOf(snapshot),
        uploadedBy: snapshot.actorId,
        format: parsed.format,
        parseStatus: parsed.status,
        totals: parsed.totals,
        vatRate: parsed.vatRate,
        laborHours: parsed.laborHours,
        sections: parsed.sections,
        extras: parsed.extras ?? [],
        issues: parsed.issues,
        issuesReviewedBy: null,
        confirmedBy: null,
        confirmedAt: null,
      };
      await store.update(
        (s) => ({
          ...s,
          estimateVersions: [version, ...s.estimateVersions],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.upload",
              entityId: version.id,
              // Имя файла в журнал не пишется: в именах смет адреса объектов
              detail: `Смета загружена, версия ${version.version}, замечаний ${parsed.issues.length}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(version);
    },

    discardEstimateVersion: async (id) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const version = snapshot.estimateVersions.find((v) => v.id === id);
      if (!version) throw new GasOpsError("not-found", "Версия сметы не найдена.");
      if (version.confirmedAt !== null) {
        throw new GasOpsError(
          "not-allowed",
          "Версия подтверждена: по ней посчитана стоимость. Загрузите новую версию.",
        );
      }
      // Отмена импорта убирает и файл: иначе тот же файл потом считается «Уже загружена»
      await store.update(
        (s) => ({
          ...removeEstimate(s, id).snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.discard",
              entityId: id,
              detail: `Импорт сметы отменён, версия ${version.version}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(undefined);
    },

    setUserRole: async (input) => {
      const snapshot = await store.read();
      const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
      if (actor?.role !== "admin") {
        throw new GasOpsError("not-allowed", "Роли меняет администратор.");
      }
      if (input.userId === actor.id) {
        throw new GasOpsError("not-allowed", "Свою роль администратор не меняет.");
      }
      const user = snapshot.users.find((u) => u.id === input.userId);
      if (!user) throw new GasOpsError("not-found", "Пользователь не найден.");
      const next: User = { ...user, role: input.role };
      await store.update(
        (s) => ({
          ...s,
          users: s.users.map((u) => (u.id === user.id ? next : u)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "user.role",
              entityId: user.id,
              detail: `${user.name}: ${ROLE_LABEL[user.role]} → ${ROLE_LABEL[input.role]}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next);
    },

    linkEstimateVersion: async (input) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const v = mustVersion(snapshot, input.id);
      if (v.confirmedAt) throw new GasOpsError("already-reviewed", "Версия уже подтверждена.");
      const object = snapshot.objects.find((o) => o.id === input.objectId);
      if (!object) throw new GasOpsError("no-object", "Объект не найден.");
      const linked: EstimateVersion = {
        ...v,
        objectId: object.id,
        version: nextVersion(
          object.id,
          snapshot.estimateVersions.filter((x) => x.id !== v.id),
        ),
      };
      const next = await store.update(
        (s) => ({
          ...withSections(s, object.id, linked, input.pressureMode),
          objects: s.objects.map((o) =>
            o.id === object.id && !o.sourceFileId && linked.fileId
              ? { ...o, sourceFileId: linked.fileId }
              : o,
          ),
          estimateVersions: s.estimateVersions.map((x) => (x.id === v.id ? linked : x)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.link",
              entityId: v.id,
              detail: `Смета привязана к объекту ${object.code}, версия ${linked.version}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(mustVersion(next, v.id));
    },

    reviewEstimateIssues: async (id) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const v = mustVersion(snapshot, id);
      const next = await store.update(
        (s) => ({
          ...s,
          estimateVersions: s.estimateVersions.map((x) =>
            x.id === id ? { ...x, issuesReviewedBy: s.actorId } : x,
          ),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.issues-reviewed",
              entityId: id,
              detail: `Замечания разбора проверены: ${v.issues.length}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(mustVersion(next, id));
    },

    correctEstimateValue: async (input) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const v = mustVersion(snapshot, input.id);
      const result = correctVersion(
        v,
        { target: input.target, kopecks: input.kopecks, note: input.note },
        snapshot.actorId,
        nowOf(snapshot),
      );
      if (!result.ok) throw new GasOpsError("comment-required", result.reason);
      const { correction } = result;
      const rub = (k: number) =>
        (k / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const next = await store.update(
        (s) => ({
          ...s,
          estimateVersions: s.estimateVersions.map((x) => (x.id === v.id ? result.version : x)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.corrected",
              entityId: v.id,
              detail: `${correction.label}: ${rub(correction.fromKopecks)} → ${rub(correction.toKopecks)} ₽. Основание: ${correction.note}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(mustVersion(next, v.id));
    },

    confirmEstimateVersion: async (id) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const v = mustVersion(snapshot, id);
      const ready = canConfirmVersion(v);
      if (!ready.ok) throw new GasOpsError("estimate-not-ready", ready.reason);
      const objectId = v.objectId!;
      const rule = ruleFor(objectId, snapshot.costRules);
      const amountRub = workCostRub(v, rule);
      if (amountRub === null) {
        throw new GasOpsError(
          "estimate-not-ready",
          `В смете нет строк для правила «${ruleFormula(rule.terms)}». Введите сумму вручную.`,
        );
      }
      const at = nowOf(snapshot);
      const existing = snapshot.estimates.find((e) => e.objectId === objectId);
      const estimate: Estimate = {
        id: existing?.id ?? newId("est"),
        objectId,
        version: v.version,
        amountRub,
        status: "confirmed",
        origin: "estimate",
        confirmedBy: snapshot.actorId,
        confirmedAt: at,
        note: `${ruleFormula(rule.terms)}${rule.status === "needs-agreement" ? " (правило требует согласования)" : ""}`,
        source: "mock",
      };
      let changed = 0;
      let stale = 0;
      let waiting = 0;
      let locked = 0;
      let kept = 0;
      const next = await store.update((s) => {
        const withVersion: GasOpsSnapshot = {
          ...withSections(s, objectId, v),
          estimateVersions: s.estimateVersions.map((x) =>
            x.id === id ? { ...x, confirmedBy: s.actorId, confirmedAt: at } : x,
          ),
          estimates: [...s.estimates.filter((e) => e.objectId !== objectId), estimate],
        };
        const applied = applyCost(
          withVersion,
          objectId,
          amountRub,
          `Подтверждена смета версии ${v.version}: ${amountRub} ₽`,
        );
        changed = applied.changed;
        stale = applied.stale;
        waiting = applied.waiting;
        locked = applied.locked;
        kept = applied.kept;
        return {
          ...applied.snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.confirm",
              entityId: estimate.id,
              detail: `Смета версии ${v.version}: ${amountRub} ₽ по правилу «${ruleFormula(rule.terms)}», пересчитано записей ${applied.changed}`,
            }),
            ...s.audit,
          ],
        };
      }, snapshot);
      return done({
        version: mustVersion(next, id),
        estimate: next.estimates.find((e) => e.id === estimate.id)!,
        changedEntries: changed,
        waitingEntries: waiting,
        lockedEntries: locked,
        keptEntries: kept,
        staleReports: stale,
      });
    },

    confirmCostRule: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Правило подтверждает сметчик или менеджер.");
      const current =
        snapshot.costRules.find((r) => r.objectId === input.objectId) ??
        (input.objectId === null ? ruleFor("", snapshot.costRules) : null);
      if (!current || !sameTerms(current.terms, input.terms)) {
        throw new GasOpsError(
          "rule-changed",
          "Правило уже изменили. Обновите экран и проверьте состав.",
        );
      }
      const savedBy = ruleHistory(current).at(-1)?.savedBy ?? null;
      const samePerson = savedBy === snapshot.actorId;
      if (samePerson && snapshot.reviewSettings.secondRuleApprover) {
        throw new GasOpsError(
          "same-person",
          "Правило подтверждает другой человек: так настроено в «Режиме проверки».",
        );
      }
      const rule = confirmRule(current, snapshot.actorId, nowOf(snapshot));
      const next = await store.update(
        (s) => ({
          ...s,
          costRules: [...s.costRules.filter((r) => r.objectId !== input.objectId), rule],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "cost-rule.confirm",
              entityId: rule.id,
              detail: `${input.objectId ? "Для объекта" : "Для компании"}, редакция ${rule.revision}: ${ruleFormula(rule.terms)}${samePerson ? ", сохранил и подтвердил один человек" : ""}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.costRules.find((r) => r.id === rule.id)!);
    },

    saveCostRule: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Правило меняет сметчик или менеджер.");
      const invalid = validateTerms(input.terms);
      if (invalid) throw new GasOpsError("rule-invalid", invalid);
      if (input.objectId && !snapshot.objects.some((o) => o.id === input.objectId)) {
        throw new GasOpsError("not-found", "Объект не найден. Обновите экран.");
      }
      const own = snapshot.costRules.find((r) => r.objectId === input.objectId) ?? null;
      const current = own ?? (input.objectId === null ? ruleFor("", snapshot.costRules) : null);
      if (current && sameTerms(current.terms, input.terms)) {
        throw new GasOpsError("rule-invalid", "Состав не изменился.");
      }
      const rule = reviseRule(
        own ?? (input.objectId ? null : current),
        input,
        snapshot.actorId,
        nowOf(snapshot),
      );
      let change: CostRuleChange | null = null;
      await store.update((s) => {
        const applied = applyRuleChange(
          s,
          input.objectId,
          rule,
          `Правило стоимости, редакция ${rule.revision}: ${ruleFormula(rule.terms)}`,
        );
        change = applied.change;
        return {
          ...applied.snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "cost-rule.save",
              entityId: rule.id,
              detail: `${input.objectId ? "Для объекта" : "Для компании"}, редакция ${rule.revision}: ${ruleFormula(rule.terms)}, пересчитано записей ${applied.change.changedEntries}`,
            }),
            ...s.audit,
          ],
        };
      }, snapshot);
      return done(change!);
    },

    undoCostRule: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Правило меняет сметчик или менеджер.");
      const own = snapshot.costRules.find((r) => r.objectId === input.objectId);
      const last = own ? ruleHistory(own).at(-1) : null;
      if (!own || !last || last.revision !== input.revision || !last.savedBy) {
        throw new GasOpsError(
          "nothing-to-undo",
          "Эту редакцию уже не отменить: правило изменилось.",
        );
      }
      const previous = revertRule(own);
      let change: CostRuleChange | null = null;
      await store.update((s) => {
        const applied = applyRuleChange(
          s,
          input.objectId,
          previous,
          `Отменена редакция ${input.revision} правила стоимости`,
        );
        change = applied.change;
        return {
          ...applied.snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "cost-rule.undo",
              entityId: own.id,
              detail: `Отменена редакция ${input.revision}: ${previous ? ruleFormula(previous.terms) : "правило компании"}`,
            }),
            ...s.audit,
          ],
        };
      }, snapshot);
      return done(change!);
    },

    resetObjectRule: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Правило меняет сметчик или менеджер.");
      const own = snapshot.costRules.find((r) => r.objectId === input.objectId);
      if (!own) {
        throw new GasOpsError("nothing-to-undo", "У объекта уже правило компании.");
      }
      const object = snapshot.objects.find((o) => o.id === input.objectId);
      let change: CostRuleChange | null = null;
      await store.update((s) => {
        const applied = applyRuleChange(
          s,
          input.objectId,
          null,
          "Объект снова по правилу компании",
        );
        change = applied.change;
        return {
          ...applied.snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "cost-rule.reset",
              entityId: own.id,
              detail: `${object?.code ?? "Объект"}: своё правило снято, действует правило компании «${ruleFormula(ruleFor(input.objectId, applied.snapshot.costRules).terms)}», пересчитано записей ${applied.change.changedEntries}`,
            }),
            ...s.audit,
          ],
        };
      }, snapshot);
      return done(change!);
    },

    applySchedule: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "График загружает менеджер.");
      const previous = snapshot.schedule;
      await store.update(
        (s) => ({
          ...s,
          schedule: {
            rows: input.rows,
            fileName: input.fileName,
            appliedAt: nowOf(s),
            appliedBy: s.actorId,
          },
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "schedule.apply",
              entityId: "schedule",
              detail: `График недели применён: строк ${input.rows.length}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(previous);
    },

    restoreSchedule: async (previous) => {
      await store.update((s) => ({
        ...s,
        schedule: previous,
        audit: [
          audit(s, {
            actor: s.actorId,
            action: "schedule.undo",
            entityId: "schedule",
            detail: "Применение графика отменено",
          }),
          ...s.audit,
        ],
      }));
      return done(undefined);
    },

    setBrigadeWeek: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Отметки бригад ставит менеджер.");
      const brigade = snapshot.brigades.find((b) => b.id === input.brigadeId);
      if (!brigade) throw new GasOpsError("not-found", "Бригада не найдена.");
      const next = await store.update(
        (s) => ({
          ...s,
          brigadeAvailability: setBrigadeStatus(s.brigadeAvailability, input),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "brigade.week",
              entityId: brigade.id,
              detail: `${brigade.code}: ${input.status === "working" ? "работает" : "в отпуске"} на неделе с ${input.weekFrom}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.brigadeAvailability);
    },

    setReviewSettings: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Режим проверки меняет менеджер или администратор.");
      const threshold = Math.min(100, Math.max(50, Math.round(input.thresholdPercent)));
      // Автопилот (ADR-070): решение по числу совпадения. Ниже порога включить можно только
      // явным согласием менеджера, которое видно в журнале вместе с числом
      const agreement = autopilotAgreement({
        entries: snapshot.entries.map((e) => ({
          id: e.id,
          autoDecision: retroDecision(snapshot, e),
          retro: !e.autoDecision,
        })),
        reviews: snapshot.reviews,
        now: nowOf(snapshot),
      });
      const legacy = modeAvailability(input.mode, accuracyOf(snapshot.reviews), threshold);
      const pilot = autopilotAvailability(agreement);
      const switching = input.mode === "none" && snapshot.reviewSettings.mode !== "none";
      if (input.mode === "none" && !legacy.ok && !pilot.ok && !input.acceptBelowTarget)
        throw new GasOpsError("mode-unavailable", pilot.reason);
      const samplePercent = Math.min(
        100,
        Math.max(
          1,
          Math.round(
            input.samplePercent ??
              snapshot.reviewSettings.samplePercent ??
              DEFAULT_AUTOPILOT.samplePercent,
          ),
        ),
      );
      const next = await store.update(
        (s) => ({
          ...s,
          reviewSettings: {
            mode: input.mode,
            thresholdPercent: threshold,
            changedBy: s.actorId,
            changedAt: nowOf(s),
            secondRuleApprover:
              input.secondRuleApprover ?? s.reviewSettings.secondRuleApprover ?? false,
            samplePercent,
          },
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "review.mode",
              entityId: "review-settings",
              detail: `Режим «${REVIEW_MODE_LABEL[s.reviewSettings.mode]}» → «${REVIEW_MODE_LABEL[input.mode]}», порог ${threshold}%${input.mode === "none" ? `, выборочная проверка ${samplePercent}%, совпадение ${agreement.percent === null ? `не набрано, решений ${agreement.total}` : fmtPercent(agreement.percent)} при пороге ${fmtPercent(AUTOPILOT_TARGET_PERCENT)}${switching && !pilot.ok ? ", включено ниже порога по решению менеджера" : ""}` : ""}${(input.secondRuleApprover ?? s.reviewSettings.secondRuleApprover) ? ", правило подтверждает второй человек" : ""}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.reviewSettings);
    },

    finalCheck: async () => {
      const snapshot = await store.read();
      mustManager(snapshot, "Итоговую проверку проводит менеджер.");
      const list = finalCheckList(snapshot.entries, snapshot.finalChecks, snapshot.week.days);
      const check: FinalCheck = {
        id: newId("fch"),
        week: snapshot.week.from,
        at: nowOf(snapshot),
        by: snapshot.actorId,
        entryIds: list.map((e) => e.id),
      };
      await store.update(
        (s) => ({
          ...s,
          finalChecks: [check, ...s.finalChecks],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "report.final-check",
              entityId: check.id,
              detail: `Итоговая проверка: подтверждено записей без ручного решения ${list.length}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(check);
    },

    issueReport: async () => {
      const snapshot = await store.read();
      mustManager(snapshot, "Отчёт сдаёт менеджер.");
      const left = finalCheckList(snapshot.entries, snapshot.finalChecks, snapshot.week.days);
      if (left.length > 0) {
        throw new GasOpsError(
          "final-check-required",
          `Перед сдачей нужна итоговая проверка: ${left.length} записей без ручного подтверждения.`,
        );
      }
      const week = new Set(snapshot.week.days);
      const included = reportEntries(snapshot.entries, "confirmed").filter((e) => week.has(e.day));
      const issue: ReportIssue = {
        id: newId("rep"),
        weekFrom: snapshot.week.from,
        issuedAt: nowOf(snapshot),
        issuedBy: snapshot.actorId,
        totalRub: included.reduce((a, e) => a + (e.amountRub ?? 0), 0),
        objectIds: [...new Set(included.map((e) => e.objectId))],
        stale: false,
        staleReason: null,
      };
      await store.update(
        (s) => ({
          ...s,
          reportIssues: [issue, ...s.reportIssues],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "report.issue",
              entityId: issue.id,
              detail: `Отчёт недели сдан: ${issue.totalRub} ₽, объектов ${issue.objectIds.length}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(issue);
    },

    fieldSnapshot: async (brigadeId) => done(fieldFor(await store.read(), brigadeId)),

    answerClarify: async (input) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      const entry = mustFind(snapshot, input.id);
      const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
      if (actor?.role === "foreman" && actor.brigadeId !== entry.brigadeId) {
        throw new GasOpsError("not-allowed", "Это запись другой бригады.");
      }
      mustBeOpen(snapshot, entry.day);
      if (entry.status !== "clarify") {
        throw new GasOpsError("already-reviewed", "Вопроса по записи уже нет. Обновите экран.");
      }
      const text = input.text.trim();
      if (!text) throw new GasOpsError("comment-required", "Напишите ответ менеджеру.");
      const draft: TimeEntry = { ...entry, status: "pending", note: text };
      const review: Review = {
        id: newId("rev"),
        entryId: entry.id,
        action: "answer",
        actor: snapshot.actorId,
        at: nowOf(snapshot),
        comment: text,
        changes: [
          {
            field: STATUS_FIELD,
            from: ENTRY_STATUS_LABEL.clarify,
            to: ENTRY_STATUS_LABEL.pending,
          },
        ],
      };
      const next = await store.update(
        (s) => ({
          ...s,
          entries: s.entries.map((e) => (e.id === entry.id ? draft : e)),
          reviews: [review, ...s.reviews],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "entry.answer",
              entityId: entry.id,
              detail: `${entry.number}: ${text}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.entries.find((e) => e.id === entry.id)!);
    },

    closeWeek: async (input) => {
      const snapshot = await store.read();
      mustDirector(snapshot, "Неделю закрывает руководитель.");
      const state = periodState(snapshot.periods, snapshot.week.from);
      if (state.closed) {
        throw new GasOpsError(
          "period-closed",
          `Неделя уже закрыта, версия v${state.closed.version}.`,
        );
      }
      const reasons = weekReasons(snapshot);
      const left = blockingReasons(reasons, input.accepted);
      if (left.length > 0) {
        throw new GasOpsError(
          "close-blocked",
          `До закрытия осталось причин: ${left.length}. Первая: ${left[0]!.text}.`,
        );
      }
      const keys = new Set(reasons.map((r) => r.key));
      const version: PeriodVersion = {
        id: newId("per"),
        weekFrom: snapshot.week.from,
        weekTo: snapshot.week.to,
        version: state.nextVersion,
        closedAt: nowOf(snapshot),
        closedBy: snapshot.actorId,
        ...freezeWeek(snapshot.entries, snapshot.week.days),
        accepted: input.accepted
          .filter((a) => keys.has(a.key))
          .map((a) => ({ key: a.key, reason: a.reason.trim() })),
        reopenedAt: null,
        reopenedBy: null,
        reopenReason: null,
      };
      await store.update(
        (s) => ({
          ...s,
          periods: [...s.periods, version],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "period.close",
              entityId: version.id,
              detail: `Неделя ${version.weekFrom} закрыта, версия v${version.version}: ${version.totals.accruedRub} ₽, записей ${version.totals.count}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(version);
    },

    reopenWeek: async (input) => {
      const snapshot = await store.read();
      mustDirector(snapshot, "Неделю переоткрывает руководитель.");
      const reason = input.reason.trim();
      if (!reason) throw new GasOpsError("comment-required", "Укажите причину переоткрытия.");
      const closed = periodState(snapshot.periods, snapshot.week.from).closed;
      if (!closed) throw new GasOpsError("not-found", "Неделя не закрыта.");
      const reopened: PeriodVersion = {
        ...closed,
        reopenedAt: nowOf(snapshot),
        reopenedBy: snapshot.actorId,
        reopenReason: reason,
      };
      await store.update(
        (s) => ({
          ...s,
          periods: s.periods.map((p) => (p.id === closed.id ? reopened : p)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "period.reopen",
              entityId: closed.id,
              detail: `Неделя ${closed.weekFrom} переоткрыта, v${closed.version} сохранена: ${reason}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(reopened);
    },

    setRate: async (input) => {
      const snapshot = await store.read();
      mustDirector(snapshot, "Ставки задаёт руководитель или администратор.");
      if (!Number.isFinite(input.rubPerHour) || input.rubPerHour <= 0) {
        throw new GasOpsError("bad-time", "Ставка должна быть больше нуля.");
      }
      // Новая ставка закрывает прежнюю того же адресата накануне своей даты
      const dayBefore = new Date(`${input.from}T00:00:00Z`);
      dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
      const until = dayBefore.toISOString().slice(0, 10);
      const rate: Rate = {
        id: newId("rate"),
        employeeId: input.employeeId,
        brigadeId: input.employeeId ? null : input.brigadeId,
        rubPerHour: Math.round(input.rubPerHour),
        from: input.from,
        to: null,
        source: "mock",
      };
      const same = (r: Rate) =>
        r.employeeId === rate.employeeId &&
        (rate.employeeId !== null || r.brigadeId === rate.brigadeId);
      await store.update(
        (s) => ({
          ...s,
          rates: [
            ...s.rates.map((r) =>
              same(r) && r.to === null && r.from < input.from ? { ...r, to: until } : r,
            ),
            rate,
          ],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "rate.set",
              entityId: rate.id,
              detail: `Ставка ${rate.rubPerHour} ₽/ч с ${rate.from}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(rate);
    },

    addCrewMember: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Состав бригады меняет менеджер или администратор.");
      const name = input.name.trim();
      if (!name) throw new GasOpsError("comment-required", "Укажите имя.");
      const member: CrewMember = {
        id: newId("crw"),
        brigadeId: input.brigadeId,
        employeeId: newId("emp"),
        name,
        role: "worker",
        from: input.from,
        to: null,
        source: "mock",
      };
      await store.update(
        (s) => ({
          ...s,
          crew: [...s.crew, member],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "crew.add",
              entityId: member.id,
              detail: `${name} в составе с ${input.from}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(member);
    },

    endCrewMember: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Состав бригады меняет менеджер или администратор.");
      const member = snapshot.crew.find((m) => m.id === input.id);
      if (!member) throw new GasOpsError("not-found", "Человек не найден в составе.");
      if (member.from && input.to < member.from) {
        throw new GasOpsError("bad-time", "Дата выхода раньше даты входа в состав.");
      }
      const ended: CrewMember = { ...member, to: input.to };
      await store.update(
        (s) => ({
          ...s,
          crew: s.crew.map((m) => (m.id === member.id ? ended : m)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "crew.end",
              entityId: member.id,
              detail: `${member.name} в составе по ${input.to}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(ended);
    },

    importDirectory: async (input) => {
      const snapshot = await store.read();
      if (input.kind === "rates")
        mustDirector(snapshot, "Ставки задаёт руководитель или администратор.");
      else mustManager(snapshot, "Бригады и сотрудников ведёт менеджер или администратор.");
      const plan = planDirectoryImport(
        input.kind,
        input.rows,
        directoryState(snapshot),
        input.skipped ?? [],
      );
      const changes = [...plan.added, ...plan.updated].sort((a, b) => a.row - b.row);
      if (changes.length === 0) {
        return done({ added: 0, updated: 0, skipped: plan.skipped, undoId: null });
      }
      const undoId = newId("imp");
      await store.update((s) => {
        let next: GasOpsSnapshot = s;
        for (const change of changes) {
          if (change.kind === "brigade-add") {
            const id = newId("brg");
            const codes = next.brigades.map((b) => Number(b.code)).filter(Number.isFinite);
            const brigade: Brigade = {
              id,
              groupId: next.brigades.at(-1)?.groupId ?? next.groups[0]!.id,
              name: change.name,
              code: String(Math.max(0, ...codes) + 1),
              excelRow: null,
              source: "mock",
              phone: change.phone,
            };
            next = { ...next, brigades: [...next.brigades, brigade] };
            if (change.lead) next = withLead(next, id, change.lead);
          } else if (change.kind === "brigade-update") {
            next = {
              ...next,
              brigades: next.brigades.map((b) =>
                b.id === change.brigadeId && change.phone !== null
                  ? { ...b, phone: change.phone }
                  : b,
              ),
            };
            if (change.lead) next = withLead(next, change.brigadeId, change.lead);
          } else if (change.kind === "member-add") {
            next = {
              ...next,
              crew: [
                ...next.crew,
                {
                  id: newId("crw"),
                  brigadeId: change.brigadeId,
                  employeeId: newId("emp"),
                  name: change.name,
                  role: "worker",
                  from: change.from,
                  to: null,
                  source: "mock",
                },
              ],
            };
          } else if (change.kind === "member-move") {
            next = {
              ...next,
              crew: [
                ...next.crew.map((m) =>
                  m.id === change.memberId
                    ? {
                        ...m,
                        to: m.from && m.from >= change.from ? m.from : dayBefore(change.from),
                      }
                    : m,
                ),
                {
                  id: newId("crw"),
                  brigadeId: change.brigadeId,
                  employeeId: change.employeeId,
                  name: change.name,
                  role: "worker",
                  from: change.from,
                  to: null,
                  source: "mock",
                },
              ],
            };
          } else {
            const same = (r: Rate) =>
              r.employeeId === change.employeeId &&
              (change.employeeId !== null || r.brigadeId === change.brigadeId);
            next = {
              ...next,
              rates: change.update
                ? next.rates.map((r) =>
                    same(r) && r.from === change.from ? { ...r, rubPerHour: change.rubPerHour } : r,
                  )
                : [
                    ...next.rates.map((r) =>
                      same(r) && r.to === null && r.from < change.from
                        ? { ...r, to: dayBefore(change.from) }
                        : r,
                    ),
                    {
                      id: newId("rate"),
                      employeeId: change.employeeId,
                      brigadeId: change.employeeId ? null : change.brigadeId,
                      rubPerHour: change.rubPerHour,
                      from: change.from,
                      to: null,
                      source: "mock",
                    },
                  ],
            };
          }
        }
        return {
          ...next,
          directoryUndo: {
            id: undoId,
            kind: input.kind,
            by: s.actorId,
            at: nowOf(s),
            added: plan.added.length,
            updated: plan.updated.length,
            before: { brigades: s.brigades, employees: s.employees, crew: s.crew, rates: s.rates },
            after: directoryFingerprint(next),
          },
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "directory.import",
              entityId: input.kind,
              // Имена людей в журнал не пишутся: только счётчики
              detail: `Импорт «${input.kind}»: добавлено ${plan.added.length}, обновлено ${plan.updated.length}, пропущено ${plan.skipped.length}`,
            }),
            ...s.audit,
          ],
        };
      }, snapshot);
      return done({
        added: plan.added.length,
        updated: plan.updated.length,
        skipped: plan.skipped,
        undoId,
      });
    },

    undoDirectoryImport: async (input) => {
      const snapshot = await store.read();
      const last = snapshot.directoryUndo ?? null;
      if (!last || last.id !== input.id) {
        throw new GasOpsError("nothing-to-undo", "Этот импорт уже не отменить.");
      }
      if (last.kind === "rates")
        mustDirector(snapshot, "Ставки задаёт руководитель или администратор.");
      else mustManager(snapshot, "Бригады и сотрудников ведёт менеджер или администратор.");
      if (directoryFingerprint(snapshot) !== last.after) {
        throw new GasOpsError(
          "nothing-to-undo",
          "После импорта справочник уже меняли: отмена стёрла бы эти правки. Исправьте по одной.",
        );
      }
      await store.update(
        (s) => ({
          ...s,
          brigades: last.before.brigades,
          employees: last.before.employees,
          crew: last.before.crew,
          rates: last.before.rates,
          directoryUndo: null,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "directory.import.undo",
              entityId: last.kind,
              detail: `Отменён импорт «${last.kind}»: добавлено было ${last.added}, обновлено ${last.updated}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done({ added: last.added, updated: last.updated });
    },

    addObject: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Объект добавляет менеджер или администратор.");
      const label = input.label.trim();
      const code = input.code.trim();
      if (!label) throw new GasOpsError("comment-required", "Укажите адрес объекта.");
      if (!code) throw new GasOpsError("comment-required", "Укажите номер объекта.");
      const taken = snapshot.objects.find((o) => normName(o.code) === normName(code));
      if (taken) {
        throw new GasOpsError("duplicate", `Номер ${code} уже у объекта «${taken.label}».`);
      }
      const object: WorkObject = {
        id: newId("obj"),
        label,
        settlement: null,
        workType: input.workType?.trim() || null,
        code,
        source: "mock",
      };
      await store.update(
        (s) => ({
          ...s,
          objects: [...s.objects, object],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "object.add",
              entityId: object.id,
              detail: `Объект ${code} добавлен вручную`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(object);
    },

    intakeEstimateFile: async (input) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const files = snapshot.estimateFiles ?? [];
      const twin = duplicateOf(files, input.sha256);
      if (twin) {
        const v = twin.versionId
          ? snapshot.estimateVersions.find((x) => x.id === twin.versionId)
          : undefined;
        await store.update(
          (s) => ({
            ...s,
            estimateFiles: (s.estimateFiles ?? []).map((f) =>
              f.id === twin.id ? { ...f, repeats: f.repeats + 1 } : f,
            ),
          }),
          snapshot,
        );
        return done<IntakeOutcome>({
          kind: "duplicate",
          fileId: twin.id,
          versionId: v?.id ?? null,
          version: v?.version ?? null,
        });
      }
      const fileId = newId("esf");
      const status = input.parsed
        ? fileStatusOf(input.parsed)
        : { status: "unreadable" as const, reason: input.error ?? "Файл не читается как Excel" };
      const objectId = input.parsed ? knownObjectOf(snapshot, input.parsed) : null;
      const version = input.parsed
        ? versionOf(snapshot, input.parsed, input.name, objectId, fileId)
        : null;
      const previous = objectId
        ? snapshot.estimateVersions.find((x) => x.objectId === objectId)
        : undefined;
      const file: EstimateFile = {
        id: fileId,
        sha256: input.sha256,
        name: input.name,
        size: input.size,
        uploadedBy: snapshot.actorId,
        uploadedAt: nowOf(snapshot),
        storagePath: input.storagePath,
        status: status.status,
        reason: status.reason,
        versionId: version?.id ?? null,
        repeats: 0,
      };
      await store.update(
        (s) => ({
          ...s,
          estimateFiles: [file, ...(s.estimateFiles ?? [])],
          estimateVersions: version ? [version, ...s.estimateVersions] : s.estimateVersions,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.upload",
              entityId: version?.id ?? fileId,
              // Имя файла в журнал не пишется: в именах смет адреса объектов
              detail: version
                ? `Смета из папки, версия ${version.version}${objectId ? " известного объекта" : ""}, замечаний ${version.issues.length}`
                : "Файл в папке смет не распознан",
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done<IntakeOutcome>({
        kind: "added",
        fileId,
        versionId: version?.id ?? null,
        version: version?.version ?? null,
        status: status.status,
        reason: status.reason,
        match: input.parsed ? matchObject(input.parsed.header, snapshot.objects) : { kind: "new" },
        changed: previous && version ? changedSections(previous.sections, version.sections) : null,
      });
    },

    reparseEstimateFile: async (input) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const file = (snapshot.estimateFiles ?? []).find((f) => f.id === input.fileId);
      if (!file) throw new GasOpsError("not-found", "Файл сметы не найден. Обновите экран.");
      const old = file.versionId
        ? snapshot.estimateVersions.find((v) => v.id === file.versionId)
        : undefined;
      if (old?.confirmedAt) {
        throw new GasOpsError(
          "not-allowed",
          "Смета уже подтверждена: по ней посчитана стоимость. Загрузите новую версию файлом.",
        );
      }
      const status = input.parsed
        ? fileStatusOf(input.parsed)
        : { status: "unreadable" as const, reason: input.error ?? "Файл не читается как Excel" };
      const fresh = input.parsed
        ? versionOf(snapshot, input.parsed, file.name, old?.objectId ?? null, file.id)
        : null;
      const version = fresh && old ? { ...fresh, id: old.id, version: old.version } : fresh;
      await store.update(
        (s) => ({
          ...s,
          estimateFiles: (s.estimateFiles ?? []).map((f) =>
            f.id === file.id
              ? {
                  ...f,
                  status: status.status,
                  reason: status.reason,
                  versionId: version?.id ?? null,
                }
              : f,
          ),
          estimateVersions: version
            ? old
              ? s.estimateVersions.map((v) => (v.id === old.id ? version : v))
              : [version, ...s.estimateVersions]
            : s.estimateVersions.filter((v) => v.id !== old?.id),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.reparse",
              entityId: file.id,
              detail: `Смета разобрана заново: ${status.status}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done<IntakeOutcome>({
        kind: "added",
        fileId: file.id,
        versionId: version?.id ?? null,
        version: version?.version ?? null,
        status: status.status,
        reason: status.reason,
        match: input.parsed ? matchObject(input.parsed.header, snapshot.objects) : { kind: "new" },
        changed: null,
      });
    },

    assignSection: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Разделы бригадам назначает менеджер.");
      const section = (snapshot.objectSections ?? []).find(
        (s) => s.objectId === input.objectId && s.key === input.sectionKey && !s.removed,
      );
      if (!section) throw new GasOpsError("no-section", "Такого раздела нет в смете объекта.");
      if (!snapshot.brigades.some((b) => b.id === input.brigadeId))
        throw new GasOpsError("not-found", "Бригада не найдена.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.from) || (input.to !== null && input.to < input.from))
        throw new GasOpsError("bad-period", "Период назначения: начало не позже окончания.");
      const twin = overlapsAssignment(snapshot.sectionAssignments ?? [], input);
      if (twin)
        throw new GasOpsError(
          "duplicate",
          `Раздел уже назначен этой бригаде с ${twin.from}${twin.to ? ` по ${twin.to}` : ""}.`,
        );
      const assignment = {
        id: newId("sas"),
        ...input,
        title: sectionLabel(section),
        by: snapshot.actorId,
        at: nowOf(snapshot),
      };
      const brigade = snapshot.brigades.find((b) => b.id === input.brigadeId)!;
      await store.update(
        (s) => ({
          ...s,
          sectionAssignments: [...(s.sectionAssignments ?? []), assignment],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "section.assign",
              entityId: assignment.id,
              detail: `${assignment.title} → ${brigade.name}, с ${input.from}${input.to ? ` по ${input.to}` : ""}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return assignment;
    },

    unassignSection: async (id) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Назначения снимает менеджер.");
      const found = (snapshot.sectionAssignments ?? []).find((a) => a.id === id);
      if (!found) throw new GasOpsError("not-found", "Назначение не найдено. Обновите экран.");
      await store.update(
        (s) => ({
          ...s,
          sectionAssignments: (s.sectionAssignments ?? []).filter((a) => a.id !== id),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "section.unassign",
              entityId: id,
              detail: `${found.title}: назначение снято`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return { id };
    },

    setSectionDone: async ({ entryId, done: answer }) => {
      const snapshot = await store.read();
      mustTimeRole(snapshot);
      const entry = mustFind(snapshot, entryId);
      const actor = snapshot.users.find((u) => u.id === snapshot.actorId);
      if (actor?.role === "foreman" && actor.brigadeId !== entry.brigadeId)
        throw new GasOpsError("not-allowed", "Запись другой бригады.");
      // Ответ меняет предложенную долю: в закрытой неделе он не принимается, как и правка
      mustBeOpen(snapshot, entry.day);
      if (!entry.sectionKey)
        throw new GasOpsError("no-section", "У записи нет раздела: вопрос не нужен.");
      if (entry.status === "confirmed" || entry.status === "rejected")
        throw new GasOpsError("already-reviewed", "Запись уже проверена.");
      const next = await store.update(
        (s) => ({
          ...s,
          entries: s.entries.map((e) => (e.id === entryId ? { ...e, sectionDone: answer } : e)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "entry.section-done",
              entityId: entryId,
              detail: `${entry.number}: работы по разделу ${answer === null ? "вопрос пропущен" : answer ? "закончены" : "не закончены"}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next.entries.find((e) => e.id === entryId)!);
    },

    setAccrualMode: async (mode) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Режим начисления меняет менеджер или администратор.");
      const next = await store.update(
        (s) => ({
          ...s,
          reviewSettings: { ...s.reviewSettings, accrualMode: mode },
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "settings.accrual-mode",
              entityId: "review-settings",
              detail: `Начисление: ${ACCRUAL_MODE_LABEL[mode]}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return next.reviewSettings;
    },

    createObjectFromEstimate: async (input) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const v = mustVersion(snapshot, input.versionId);
      if (v.objectId) {
        throw new GasOpsError("duplicate", "Смета уже прикреплена к объекту.");
      }
      const label = input.label.trim();
      const code = input.code.trim();
      if (!label) throw new GasOpsError("comment-required", "Укажите адрес или название объекта.");
      if (!code) throw new GasOpsError("comment-required", "Укажите номер объекта.");
      const taken = objectTaken(
        { address: input.address, estimateNumber: input.estimateNumber, code },
        snapshot.objects,
      );
      if (taken) {
        throw new GasOpsError(
          "duplicate",
          `Объект уже есть: «${taken.label}». Прикрепите смету к нему.`,
        );
      }
      const object: WorkObject = {
        id: newId("obj"),
        label,
        settlement: input.address?.settlement ?? null,
        workType: input.workType?.trim() || null,
        code,
        source: "mock",
        address: input.address,
        estimateNumber: input.estimateNumber?.trim() || null,
        sourceFileId: v.fileId ?? null,
      };
      const linked: EstimateVersion = { ...v, objectId: object.id, version: 1 };
      await store.update(
        (s) => ({
          ...withSections(
            { ...s, objects: [...s.objects, object] },
            object.id,
            linked,
            input.pressureMode,
          ),
          estimateVersions: s.estimateVersions.map((x) => (x.id === v.id ? linked : x)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "object.from-estimate",
              entityId: object.id,
              detail: `Объект ${code} создан из сметы: разделов ${v.sections.length}${addressKey(input.address) ? ", адрес из шапки" : ""}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(object);
    },

    addBrigade: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Бригаду добавляет менеджер или администратор.");
      const name = input.name.trim();
      if (!name) throw new GasOpsError("comment-required", "Укажите название бригады.");
      if (!snapshot.groups.some((g) => g.id === input.groupId)) {
        throw new GasOpsError("not-found", "Подразделение не найдено в справочнике.");
      }
      const taken = snapshot.brigades.find((b) => normName(b.name) === normName(name));
      if (taken) throw new GasOpsError("duplicate", `Бригада «${taken.name}» уже есть.`);
      // Код по порядку: Б-9, Б-10; занятые коды не повторяются
      const codes = new Set(snapshot.brigades.map((b) => normName(b.code)));
      let n = snapshot.brigades.length + 1;
      while (codes.has(normName(`Б-${n}`))) n += 1;
      const brigade: Brigade = {
        id: newId("brg"),
        groupId: input.groupId,
        name,
        code: `Б-${n}`,
        excelRow: null,
        source: "mock",
        phone: input.phone?.trim() || null,
      };
      await store.update(
        (s) => ({
          ...s,
          brigades: [...s.brigades, brigade],
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "brigade.add",
              entityId: brigade.id,
              detail: `Бригада «${name}» добавлена вручную, код ${brigade.code}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(brigade);
    },

    deleteEstimate: async (versionId) => {
      const snapshot = await store.read();
      mustEstimateEditor(snapshot);
      const block = estimateRemovalBlock(snapshot, versionId);
      if (block?.kind === "not-found") {
        throw new GasOpsError("not-found", "Смета не найдена. Обновите экран.");
      }
      if (block) throw new GasOpsError("not-allowed", ESTIMATE_BLOCK_TEXT[block.kind]);
      const version = snapshot.estimateVersions.find((v) => v.id === versionId);
      const result = removeEstimate(snapshot, versionId);
      await store.update(
        (s) => ({
          ...removeEstimate(s, versionId).snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "estimate.delete",
              entityId: versionId,
              detail: `Смета удалена, версия ${version?.version ?? "?"}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(result.counts);
    },

    deleteObject: async (objectId) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Объекты удаляет менеджер или администратор.");
      const object = snapshot.objects.find((o) => o.id === objectId);
      if (!object) throw new GasOpsError("not-found", "Объект не найден. Обновите экран.");
      const locked = lockedObjectDays(snapshot, objectId, (day) =>
        isDayLocked(snapshot.periods, day),
      );
      if (locked.length > 0) {
        throw new GasOpsError(
          "period-closed",
          "У объекта есть записи закрытой недели. Переоткройте неделю или очистите данные целиком.",
        );
      }
      const result = removeObject(snapshot, objectId);
      await store.update(
        (s) => ({
          ...removeObject(s, objectId).snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "object.delete",
              entityId: objectId,
              // Адрес в журнал не пишется: только свой номер объекта
              detail: `Объект ${object.code} удалён: ${countsPhrase(result.counts)}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(result.counts);
    },

    updateBrigade: async (input) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Бригаду меняет менеджер или администратор.");
      const brigade = snapshot.brigades.find((b) => b.id === input.id);
      if (!brigade) throw new GasOpsError("not-found", "Бригада не найдена. Обновите экран.");
      const name = input.name.trim();
      if (!name) throw new GasOpsError("comment-required", "Укажите название бригады.");
      if (!snapshot.groups.some((g) => g.id === input.groupId)) {
        throw new GasOpsError("not-found", "Подразделение не найдено в справочнике.");
      }
      const taken = snapshot.brigades.find(
        (b) => b.id !== input.id && normName(b.name) === normName(name),
      );
      if (taken) throw new GasOpsError("duplicate", `Бригада «${taken.name}» уже есть.`);
      const next: Brigade = {
        ...brigade,
        name,
        groupId: input.groupId,
        phone: input.phone?.trim() || null,
      };
      const changes = [
        brigade.name !== next.name ? `название «${brigade.name}» → «${next.name}»` : null,
        brigade.groupId !== next.groupId ? "подразделение" : null,
        brigade.phone !== next.phone ? "телефон" : null,
      ].filter(Boolean);
      await store.update(
        (s) => ({
          ...s,
          brigades: s.brigades.map((b) => (b.id === next.id ? next : b)),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "brigade.update",
              entityId: next.id,
              detail: `Бригада ${next.code}: ${changes.join(", ") || "без изменений"}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(next);
    },

    deleteBrigade: async (id) => {
      const snapshot = await store.read();
      mustManager(snapshot, "Бригаду удаляет менеджер или администратор.");
      const brigade = snapshot.brigades.find((b) => b.id === id);
      if (!brigade) throw new GasOpsError("not-found", "Бригада не найдена. Обновите экран.");
      const entries = brigadeEntryCount(snapshot, id);
      if (entries > 0) {
        throw new GasOpsError(
          "not-allowed",
          `У бригады ${entries} ${entries === 1 ? "запись" : entries < 5 ? "записи" : "записей"} времени: такую бригаду не удаляют. Удалите объекты с её записями или очистите данные.`,
        );
      }
      await store.update(
        (s) => ({
          ...removeBrigade(s, id),
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "brigade.delete",
              entityId: id,
              detail: `Бригада «${brigade.name}» (${brigade.code}) удалена`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done({ id });
    },

    clearData: async () => {
      const snapshot = await store.read();
      mustManager(snapshot, "Данные очищает менеджер или администратор.");
      const result = clearWorkingData(snapshot);
      await store.update(
        (s) => ({
          ...clearWorkingData(s).snapshot,
          audit: [
            audit(s, {
              actor: s.actorId,
              action: "data.clear",
              entityId: "all",
              detail: `Рабочие данные очищены: ${countsPhrase(result.counts)}`,
            }),
            ...s.audit,
          ],
        }),
        snapshot,
      );
      return done(result.counts);
    },

    deleteTestEntries: async () => {
      const snapshot = await store.read();
      mustManager(snapshot, "Тестовые записи удаляет менеджер или администратор.");
      const locked = (day: string) => isDayLocked(snapshot.periods, day);
      const result = removeTestEntries(snapshot, locked);
      if (result.removed > 0) {
        await store.update(
          (s) => ({
            ...removeTestEntries(s, (day) => isDayLocked(s.periods, day)).snapshot,
            audit: [
              audit(s, {
                actor: s.actorId,
                action: "entry.test-delete",
                entityId: "test",
                detail: `Удалены тестовые записи: ${result.removed}`,
              }),
              ...s.audit,
            ],
          }),
          snapshot,
        );
      }
      return { removed: result.removed, locked: result.locked };
    },

    reset: async () => {
      if (!reset) throw new GasOpsError("not-allowed", "Сброс доступен только в демонстрации.");
      return reset();
    },
  };
}

/**
 * Бригадир из импорта (F3): прежний бригадир становится монтажником, новый — сотрудник
 * с ролью «Бригадир» и строка состава. Тот же человек уже в бригаде — меняется только роль
 */
function withLead(s: GasOpsSnapshot, brigadeId: string, name: string): GasOpsSnapshot {
  const existing = s.employees.find(
    (e) => e.brigadeId === brigadeId && normName(e.name) === normName(name),
  );
  const lead: Employee = existing
    ? { ...existing, isLead: true }
    : {
        id: newId("emp"),
        brigadeId,
        name,
        isLead: true,
        maxId: null,
        excelRow: null,
        source: "mock",
      };
  const employees = [
    ...s.employees
      .filter((e) => e.id !== lead.id)
      .map((e) => (e.brigadeId === brigadeId && e.isLead ? { ...e, isLead: false } : e)),
    lead,
  ];
  const member = s.crew.find((m) => m.brigadeId === brigadeId && m.employeeId === lead.id);
  const crew = [
    ...s.crew.map((m) => {
      if (m.brigadeId !== brigadeId) return m;
      if (m.employeeId === lead.id) return { ...m, role: "lead" as const };
      return m.role === "lead" ? { ...m, role: "worker" as const } : m;
    }),
    ...(member
      ? []
      : [
          {
            id: `crw-${lead.id}`,
            brigadeId,
            employeeId: lead.id,
            name,
            role: "lead" as const,
            from: null,
            to: null,
            source: "mock" as const,
          },
        ]),
  ];
  return { ...s, employees, crew };
}

/** Порт вкладки: действие по устаревшему снимку повторяется на свежем */
export const gasOps = retrying(createGasOpsDemo());
