/**
 * Снимок модулей сервиса v1 ↔ строки таблиц `src/contracts/gas.ts` (ADR-060).
 *
 * Имена полей строк совпадают с domain, поэтому перевод почти тождественный. Отличия:
 * - позиции заявки живут своей таблицей, у заявки их нет;
 * - «все объекты» пользователя — `null` в `allowed_object_ids`;
 * - необязательное поле без значения хранится как `null` и читается обратно без ключа;
 * - состояние учёта времени до S4 лежит одной строкой `gas_state`;
 * - признаки записи (`flags`, `repeat_visit`, T7) считаются при записи из того же снимка,
 *   что видит проверяющий, и при чтении отбрасываются: в снимке их считает domain;
 * - сметы, версии смет, файлы смет и разделы объектов — своими таблицами (ADR-077).
 * Порядок строк в массиве снимка хранит `row_order`.
 */
import type { User } from "@/domain/gas-ops/model";
import { entryView } from "@/domain/gas-ops/view";
import type { SupplyRequest } from "@/domain/gas-ops/supply";
import type { GasOpsSnapshot } from "@/ports/gas-ops";

export type Row = Record<string, unknown>;
export type GasRows = Record<string, Row[]>;

/** Поля снимка до S4, которые хранятся одной строкой `gas_state` */
const STATE_KEYS = [
  "today",
  "week",
  "frames",
  "assignments",
  "actorId",
  "costRules",
  "schedule",
  "brigadeAvailability",
  "reviewSettings",
  "directoryUndo",
  "finalChecks",
  "reportIssues",
] as const;

/** Необязательные поля записи времени: в базе `null`, в снимке ключа нет */
const ENTRY_OPTIONAL = [
  "revenueInFile",
  "excelRow",
  "headcount",
  "people",
  "clientKey",
  "channel",
  "note",
  "autoDecision",
  "sectionKey",
  "sectionDone",
  "accrual",
  "isTest",
] as const;

/** Необязательные поля объекта и версии сметы (ADR-077): в базе `null`, в снимке ключа нет */
const OBJECT_OPTIONAL = ["address", "estimateNumber", "sourceFileId"] as const;
const VERSION_OPTIONAL = ["extras", "corrections", "header", "fileId"] as const;

/** Поля записи, которые база хранит для запросов сервера, а снимок считает сам */
const ENTRY_DERIVED = ["flags", "repeatVisit"] as const;

function entryRows(s: GasOpsSnapshot): Row[] {
  return s.entries.map((e) => {
    const flags = entryView(s, e).flags;
    return withNulls({ ...e, flags, repeatVisit: flags.includes("repeat-visit") }, ENTRY_OPTIONAL);
  });
}

/** Журнал растёт с головы: `row_order` от конца массива, иначе каждая запись сдвигала бы все строки */
export const PREPENDED = new Set(["gas_audit", "gas_estimate_versions"]);

const withNulls = (row: Row, keys: readonly string[]): Row => {
  const out = { ...row };
  for (const key of keys) if (out[key] === undefined) out[key] = null;
  return out;
};

const withoutNulls = (row: Row, keys: readonly string[]): Row => {
  const out = { ...row };
  for (const key of keys) if (out[key] === null) delete out[key];
  return out;
};

export function snapshotToRows(s: GasOpsSnapshot): GasRows {
  const { supply, docs } = s;
  return {
    gas_groups: s.groups.map((g) => ({ ...g })),
    gas_brigades: s.brigades.map((b) => ({ ...b })),
    gas_employees: s.employees.map((e) => ({ ...e })),
    gas_objects: s.objects.map((o) => withNulls({ ...o }, OBJECT_OPTIONAL)),
    gas_users: s.users.map((u) => ({
      ...u,
      allowedObjectIds: u.allowedObjectIds === "all" ? null : u.allowedObjectIds,
    })),
    gas_estimates: s.estimates.map((e) => ({ ...e })),
    gas_estimate_versions: s.estimateVersions.map((v) => withNulls({ ...v }, VERSION_OPTIONAL)),
    gas_estimate_files: (s.estimateFiles ?? []).map((f) => ({ ...f })),
    gas_object_sections: (s.objectSections ?? []).map((x) => ({ ...x })),
    gas_section_assignments: (s.sectionAssignments ?? []).map((x) => ({ ...x })),
    gas_section_progress: (s.sectionProgress ?? []).map((x) => ({ ...x })),
    gas_time_entries: entryRows(s),
    gas_reviews: s.reviews.map((r) => ({ ...r })),
    gas_crew_members: s.crew.map((c) => ({ ...c })),
    gas_rates: s.rates.map((r) => ({ ...r })),
    gas_period_versions: s.periods.map((p) => ({ ...p })),
    gas_audit: s.audit.map((a) => ({ ...a })),
    gas_state: [
      { key: "main", state: Object.fromEntries(STATE_KEYS.map((k) => [k, s[k] ?? null])) },
    ],
    gas_nomenclature: supply.items.map((i) => ({ ...i })),
    gas_suppliers: supply.suppliers.map((x) => ({ ...x })),
    gas_material_limits: supply.limits.map((l) => ({ ...l })),
    gas_supply_requests: supply.requests.map(({ lines: _lines, ...r }) => ({ ...r })),
    gas_supply_request_lines: supply.requests.flatMap((r) =>
      r.lines.map((l) => ({ ...l, requestId: r.id })),
    ),
    gas_offers: supply.offers.map((o) => ({ ...o })),
    gas_receipts: supply.receipts.map((r) => ({ ...r })),
    gas_participants: docs.participants.map((p) => ({ ...p })),
    gas_project_sheets: docs.sheets.map((x) => ({ ...x })),
    gas_work_kinds: docs.kinds.map((k) => ({ ...k })),
    gas_work_records: docs.works.map((w) => ({ ...w })),
    gas_exec_docs: docs.docs.map((d) => ({ ...d })),
    gas_doc_files: docs.files.map((f) => ({ ...f })),
    gas_registry_versions: docs.registries.map((r) => ({ ...r })),
    gas_journal_entries: docs.journal.map((j) => ({ ...j })),
  };
}

export function rowsToSnapshot(rows: GasRows): GasOpsSnapshot {
  const list = <T>(table: string) => (rows[table] ?? []) as T[];
  const state = (list<Row>("gas_state")[0]?.["state"] ?? {}) as Record<string, unknown>;
  const lines = new Map<string, SupplyRequest["lines"]>();
  for (const { requestId, ...line } of list<Row & { requestId: string }>(
    "gas_supply_request_lines",
  )) {
    lines.set(requestId, [
      ...(lines.get(requestId) ?? []),
      line as unknown as SupplyRequest["lines"][number],
    ]);
  }
  return {
    ...(state as Pick<GasOpsSnapshot, (typeof STATE_KEYS)[number]>),
    groups: list("gas_groups"),
    brigades: list("gas_brigades"),
    employees: list("gas_employees"),
    objects: list<Row>("gas_objects").map(
      (o) => withoutNulls(o, OBJECT_OPTIONAL) as unknown as GasOpsSnapshot["objects"][number],
    ),
    estimates: list("gas_estimates"),
    estimateVersions: list<Row>("gas_estimate_versions").map(
      (v) =>
        withoutNulls(v, VERSION_OPTIONAL) as unknown as GasOpsSnapshot["estimateVersions"][number],
    ),
    estimateFiles: list("gas_estimate_files"),
    objectSections: list("gas_object_sections"),
    sectionAssignments: list("gas_section_assignments"),
    sectionProgress: list("gas_section_progress"),
    users: list<Row>("gas_users").map(
      (u) => ({ ...u, allowedObjectIds: u["allowedObjectIds"] ?? "all" }) as User,
    ),
    entries: list<Row>("gas_time_entries").map((e) => {
      const entry = withoutNulls(e, ENTRY_OPTIONAL);
      for (const key of ENTRY_DERIVED) delete entry[key];
      return entry as unknown as GasOpsSnapshot["entries"][number];
    }),
    reviews: list("gas_reviews"),
    crew: list("gas_crew_members"),
    rates: list("gas_rates"),
    periods: list("gas_period_versions"),
    audit: list("gas_audit"),
    supply: {
      items: list("gas_nomenclature"),
      suppliers: list("gas_suppliers"),
      limits: list("gas_material_limits"),
      requests: list<Omit<SupplyRequest, "lines">>("gas_supply_requests").map((r) => ({
        ...r,
        lines: lines.get(r.id) ?? [],
      })),
      offers: list("gas_offers"),
      receipts: list("gas_receipts"),
    },
    docs: {
      participants: list("gas_participants"),
      sheets: list("gas_project_sheets"),
      kinds: list("gas_work_kinds"),
      works: list("gas_work_records"),
      docs: list("gas_exec_docs"),
      files: list("gas_doc_files"),
      registries: list("gas_registry_versions"),
      journal: list("gas_journal_entries"),
    },
  };
}
