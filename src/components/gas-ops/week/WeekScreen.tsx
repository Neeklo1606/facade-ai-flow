/**
 * «Неделя» руководителя (ADR-056, 5–6): что мешает закрыть неделю, итог, график по дням,
 * объекты и версии. Закрыть можно, когда причин нет или каждая принята как есть с причиной.
 * Закрытие фиксирует версию; переоткрытие с причиной оставляет её файл доступным.
 *
 * Цифры только из данных: прошлой недели нет — сравнения нет; ожидания нет — «Получено
 * отчётов» не считается; ставок нет — стоимость труда не показывается.
 */
import { Link } from "@tanstack/react-router";
import { NotCalculated } from "../review/remarks";
import { FinalCheckBlock } from "../report/FinalCheckBlock";
import { ReconcileUpload } from "./ReconcileUpload";
import { WeekHero } from "./WeekHero";
import { WeekBreakdown } from "./WeekBreakdown";
import { ExportMenu } from "../tabel/ExportMenu";
import { ScreenActions, ScreenCounters } from "../shell/screen-header";
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, Lock, Unlock } from "lucide-react";
import { useGasReviewPolicy } from "@/api/gas-estimates";
import { useRef, useState } from "react";
import {
  blockingReasons,
  fmtManHours,
  fmtRub,
  manHoursText,
  useGasActions,
  useGasActor,
  useGasWeek,
  useGasWeekView,
  useWeekExport,
  sheetStatus,
  sheetSync,
  versionChecksum,
  type CloseReason,
  type PeriodVersion,
} from "@/api/gas-ops";
import {
  Button,
  Card,
  ConfirmDialog,
  DataView,
  EmptyState,
  FormField,
  StatusChip,
} from "@/components/ui/mono";
import { plural } from "@/lib/format";
import { toast } from "@/lib/toast";
import { gasScreen } from "@/lib/gas-ops/screens";
import { SupplyMetrics } from "../supply/SupplyOverviewScreen";
import { DocsReadiness } from "../docs/ReadinessScreen";

const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

function dayMonth(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ""}`;
}

/** «28 сентября – 3 октября»: слово «Неделя» уже в заголовке экрана */
function weekTitle(from: string, to: string): string {
  return from.slice(5, 7) === to.slice(5, 7)
    ? `${Number(from.slice(8, 10))}–${dayMonth(to)}`
    : `${dayMonth(from)} – ${dayMonth(to)}`;
}

const KIND_TITLE: Record<CloseReason["kind"], string> = {
  pending: "Не проверено",
  clarify: "На уточнении",
  "final-check": "Без итоговой проверки",
  missing: "Нет записи по графику",
  overlap: "Пересечения времени",
  "no-estimate": "Объекты без сметы",
  "over-crew": "Состав больше бригады",
};

/** Число на плашке вида: для записей в очереди менеджера – записи, для остального – причины */
function chipCount(kind: CloseReason["kind"], list: CloseReason[]): number {
  if (kind !== "pending" && kind !== "clarify") return list.length;
  return list.reduce((sum, r) => sum + Math.max(1, r.entryIds.length), 0);
}

/** Сколько строк группы видно сразу: длинный список «нет записи» сворачивается */
const GROUP_PREVIEW = 3;
/** Объектов в таблице сразу: остальные по кнопке, на телефоне иначе экран в восемь высот */
const OBJECTS_PREVIEW = 10;

function stamp(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)} ${iso.slice(11, 16)}`;
}

export function WeekScreen() {
  const view = useGasWeekView();
  const week = useGasWeek();
  const actor = useGasActor();
  const actions = useGasActions();
  const exportWeek = useWeekExport();
  const policy = useGasReviewPolicy();
  const [busy, setBusy] = useState(false);
  const canClose = actor.role === "director" || actor.isAdmin;
  const [accepted, setAccepted] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [reopen, setReopen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [allObjects, setAllObjects] = useState(false);
  const reasonsRef = useRef<HTMLDivElement>(null);

  const { metrics, coverage, period } = view;
  const man = manHoursText({
    minutes: metrics.manMinutes,
    total: metrics.confirmed,
    missing: metrics.withoutCrew,
  });
  const closed = period.closed;
  const acceptance = Object.entries(accepted).map(([key, reason]) => ({ key, reason }));
  const left = blockingReasons(view.reasons, acceptance);

  const source =
    view.expectationSource === "schedule"
      ? "по графику заказчика"
      : view.expectationSource === "assignment"
        ? "по демо-назначениям"
        : null;

  // Неделя — финансы: бригадиру не открывается и по прямой ссылке (1.2)
  if (actor.role === "foreman") {
    return (
      <EmptyState
        title="Неделю закрывает руководитель"
        text="Ваши записи и их статусы на экране «Сегодня»."
      />
    );
  }

  /*
   * Главная кнопка в шапке (4.6): с причинами — «Закрыть неделю (N причин)» и список причин,
   * без причин — подтверждение закрытия
   */
  const closeWeek = () => {
    if (left.length > 0) {
      reasonsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      reasonsRef.current?.focus({ preventScroll: true });
      return;
    }
    setConfirm(true);
  };

  // Строка счётчиков (4.6): неизвестное не ноль, человеко-часы со ссылкой на записи
  const counters = [
    source
      ? `Получено ${coverage.received} из ${coverage.expected} ожидаемых`
      : "Графика нет: полнота не считается",
    `не проверено ${metrics.pending}`,
    `на уточнении ${metrics.clarify}`,
    `начислено ${fmtRub(metrics.accruedRub)} (только принятые)`,
  ];

  return (
    <div className="flex flex-col gap-section">
      <ScreenActions>
        <span className="flex items-center gap-1">
          <Button variant="quiet" aria-label="Прошлая неделя: в данных её нет" disabled>
            <ChevronLeft aria-hidden />
          </Button>
          <span className="type-text font-medium tnum">Неделя {weekTitle(week.from, week.to)}</span>
          <Button variant="quiet" aria-label="Следующая неделя: в данных её нет" disabled>
            <ChevronRight aria-hidden />
          </Button>
        </span>
        {closed ? (
          <StatusChip tone="up">Закрыта, версия v{closed.version}</StatusChip>
        ) : (
          <StatusChip tone="neutral">Открыта</StatusChip>
        )}
        {canClose && !closed ? (
          <Button data-tour="week-close" onClick={closeWeek}>
            <Lock aria-hidden />
            {left.length
              ? `Закрыть неделю (${left.length} ${plural(left.length, "причина", "причины", "причин")})`
              : "Закрыть неделю"}
          </Button>
        ) : null}
        {canClose && closed ? (
          <Button variant="secondary" onClick={() => setReopen(true)}>
            <Unlock aria-hidden />
            Переоткрыть с причиной
          </Button>
        ) : null}
      </ScreenActions>

      <ScreenCounters>
        <p
          className="flex flex-wrap items-center gap-x-1 text-meta text-text-2"
          data-testid="week-counters"
          data-tour="week-counters"
        >
          {/* Каждый счётчик своим куском с точкой впереди: при переносе на 390 точка
              не висит в конце строки (обход QA 23.11) */}
          {counters.map((text, i) => (
            <span key={text}>
              {i ? " · " : ""}
              {text}
            </span>
          ))}
          <span className="inline-flex flex-wrap items-center gap-x-1">
            {" · "}
            {man.value && !man.reason ? (
              // Единица уже в значении («124,25 чел.-ч»): без подписи впереди, иначе дважды
              <span>{man.value}</span>
            ) : man.value ? (
              // Сумма по записям с составом и ссылка на записи без него (ADR-062, F5)
              <NotCalculated reason={man.reason}>{man.value}</NotCalculated>
            ) : (
              <NotCalculated reason={man.reason}>чел.-ч: не рассчитано</NotCalculated>
            )}
          </span>
        </p>
      </ScreenCounters>

      <WeekHero view={view} today={week.today} />

      {view.ready && canClose ? (
        <section
          aria-label="Неделя готова к закрытию"
          data-testid="week-ready"
          className="mono-inset flex flex-col gap-3 md:flex-row md:items-center"
        >
          <p className="min-w-0 flex-1 type-text">
            {/* Пока есть причины, неделя не «готова»: строка спорила с «Закрыть (9 причин)» */}
            {left.length ? "Пора закрывать неделю" : "Неделя готова к закрытию"}:{" "}
            {view.ready.entries} {plural(view.ready.entries, "запись", "записи", "записей")},{" "}
            {view.ready.remarks} {plural(view.ready.remarks, "замечание", "замечания", "замечаний")}
            .{" "}
            {left.length
              ? `Сначала ${plural(left.length, "решите причину", "решите причины", "решите причины")} ниже. `
              : ""}
            Черновик файла готов.
          </p>
          <Button
            variant="secondary"
            className="shrink-0"
            onClick={async () => {
              try {
                const name = await exportWeek("draft");
                toast.success(`Черновик выгружен: ${name}`);
              } catch {
                toast.error("Не удалось выгрузить черновик. Повторите.");
              }
            }}
          >
            <Download aria-hidden />
            Скачать черновик
          </Button>
        </section>
      ) : null}

      {!canClose ? <p className="type-label text-ink-3">Закрывает неделю руководитель.</p> : null}
      {error ? (
        <p role="alert" className="type-label text-down">
          {error}
        </p>
      ) : null}

      {reopen ? (
        <Card title="Переоткрыть неделю">
          <div className="flex flex-col gap-3">
            <FormField label="Причина переоткрытия" hint="Версия остаётся, её файл можно скачать">
              {(props) => (
                <input
                  {...props}
                  className="mono-input focus-ring"
                  value={reopenReason}
                  onChange={(event) => setReopenReason(event.target.value)}
                  placeholder="Например, заказчик прислал исправленный график"
                />
              )}
            </FormField>
            <div className="flex flex-wrap gap-3">
              <Button
                onClick={async () => {
                  const result = await actions.reopenWeek({ reason: reopenReason });
                  if (!result.ok) return setError(result.message);
                  setError(null);
                  setReopen(false);
                  setReopenReason("");
                  setAccepted({});
                  toast.success(`Неделя переоткрыта. Версия v${result.value.version} сохранена.`);
                }}
              >
                Переоткрыть
              </Button>
              <Button variant="quiet" onClick={() => setReopen(false)}>
                Отменить
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      <div ref={reasonsRef} tabIndex={-1} className="scroll-mt-24 outline-none">
        <Card
          title={
            // Цель тура — заголовок, а не весь список: высокий список двигал подсказку
            <span data-tour="week-reasons">{closed ? "Неделя закрыта" : "Что мешает закрыть"}</span>
          }
          action={
            closed ? null : (
              <span className="type-label text-ink-3">
                {left.length ? `причин: ${left.length}` : "причин нет"}
              </span>
            )
          }
        >
          {closed ? (
            <p className="type-text text-ink-2">
              Версия v{closed.version} от {stamp(closed.closedAt)}:{" "}
              {fmtRub(closed.totals.accruedRub)}, записей {closed.totals.count}. Изменения возможны
              после переоткрытия с причиной.
            </p>
          ) : (
            <div className="flex flex-col gap-4">
              {view.reasons.length > 0 ? (
                <Readiness total={view.reasons.length} left={left} />
              ) : null}
              {/* Итоговая проверка (ADR-053, 5) переехала сюда из «Отчёта» (ADR-061, 11) */}
              <FinalCheckBlock />
              {view.reasons.length === 0 ? (
                <p className="type-text text-ink-2">Всё проверено, неделю можно закрывать.</p>
              ) : (
                // Компактно (ADR-095): на компьютере группы в две колонки, строки причин плотнее
                <div
                  className="grid gap-x-8 gap-y-5 lg:grid-cols-2"
                  aria-label="Причины до закрытия"
                  role="list"
                >
                  {groupsOf(view.reasons).map(([kind, list]) => (
                    <ReasonGroup
                      key={kind}
                      kind={kind}
                      reasons={list}
                      accepted={accepted}
                      editable={canClose}
                      onChange={(keys, text) =>
                        setAccepted((prev) => {
                          const next = { ...prev };
                          for (const key of keys) {
                            if (text === null) delete next[key];
                            else next[key] = text;
                          }
                          return next;
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>
      </div>

      <WeekBreakdown view={view} />

      <section
        aria-label="Действия недели"
        data-tour="week-actions"
        className="flex flex-wrap items-center gap-3"
      >
        <Link to="/gas/tabel" className="mono-btn mono-btn-secondary focus-ring">
          <FileSpreadsheet aria-hidden />
          Открыть табель
        </Link>
        <ExportMenu
          tour={false}
          confirmed={metrics.confirmed}
          unchecked={metrics.pending + metrics.clarify}
          finalLeft={policy.finalList.length}
          busy={busy}
          onDownload={async (kind) => {
            setBusy(true);
            try {
              const name = await exportWeek(kind);
              toast.success(
                kind === "approved" ? `Утверждённый файл: ${name}` : `Черновик выгружен: ${name}`,
              );
            } catch {
              toast.error("Не удалось выгрузить файл. Повторите.");
            } finally {
              setBusy(false);
            }
          }}
          sheetStatus={sheetStatus()}
          sheetConnected={sheetSync.connected}
          onSync={() => undefined}
        />
      </section>

      {canClose ? <ReconcileUpload /> : null}

      {period.versions.length ? (
        <Card title="Версии недели">
          <ul className="flex flex-col divide-y divide-line">
            {[...period.versions].reverse().map((version) => (
              <VersionRow key={version.id} version={version} />
            ))}
          </ul>
        </Card>
      ) : null}

      {/* Модуль 2 (ADR-057): та же сводка, что на экране «Снабжение» руководителя */}
      {gasScreen("supplyOverview").roles.includes(actor.role) ? (
        <section aria-labelledby="week-supply" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="week-supply" className="type-card">
              Снабжение
            </h2>
            <Link to="/gas/supply-overview" className="mono-btn mono-btn-quiet focus-ring">
              Подробнее
            </Link>
          </div>
          <SupplyMetrics />
        </section>
      ) : null}

      {/* Модуль 3 (ADR-058): готовность исполнительной документации по объектам */}
      {gasScreen("docsOverview").roles.includes(actor.role) ? (
        <section aria-labelledby="week-docs" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="week-docs" className="type-card">
              Исполнительная документация
            </h2>
            <Link to="/gas/docs-overview" className="mono-btn mono-btn-quiet focus-ring">
              Подробнее
            </Link>
          </div>
          <DocsReadiness />
        </section>
      ) : null}

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Закрыть неделю версией v${period.nextVersion}?`}
        text={`В версию войдут принятые записи: ${fmtRub(metrics.accruedRub)}. После закрытия записи недели не меняются, пока неделю не переоткроют с причиной.`}
        confirm="Закрыть неделю"
        onConfirm={async () => {
          setConfirm(false);
          const result = await actions.closeWeek({ accepted: acceptance });
          if (!result.ok) return setError(result.message);
          setError(null);
          toast.success(`Неделя закрыта, версия v${result.value.version}`);
        }}
      />
    </div>
  );
}

/**
 * Готовность недели (ADR-066): шкала «решено / осталось» и оставшиеся причины по видам.
 * Решённой считается причина, принятая как есть с текстом причины
 */
function Readiness({ total, left }: { total: number; left: readonly CloseReason[] }) {
  const done = total - left.length;
  const kinds = groupsOf(left);
  return (
    <div className="flex flex-col gap-2.5" data-testid="week-readiness">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-body-strong">
          {left.length === 0
            ? "Все причины решены"
            : `Осталось ${left.length} ${plural(left.length, "причина", "причины", "причин")}`}
        </p>
        <span className="type-small text-ink-3 tnum">
          решено {done} из {total}
        </span>
      </div>
      <div
        className="ready-track"
        role="progressbar"
        aria-label="Готовность недели к закрытию"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        {done > 0 ? <span className="bg-up" style={{ flexGrow: done }} /> : null}
        {left.length > 0 ? <span className="bg-flame" style={{ flexGrow: left.length }} /> : null}
      </div>
      {kinds.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Осталось по видам">
          {kinds.map(([kind, list]) => (
            <li key={kind}>
              {/* Плашка ведёт к своей группе ниже: длинный список не листается вслепую */}
              <a
                href={`#week-reason-${kind}`}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-pill bg-panel-2 px-3 type-small hover:bg-panel-3 focus-ring lg:min-h-control-sm"
              >
                {KIND_TITLE[kind]}
                {/* Непроверенные и уточнения считаются записями, а не причинами: одна причина
                    «не проверено» держит 6 записей, и «Не проверено 1» спорило со строкой ниже */}
                <span className="font-semibold tnum">{chipCount(kind, list)}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function groupsOf(reasons: readonly CloseReason[]): [CloseReason["kind"], CloseReason[]][] {
  const map = new Map<CloseReason["kind"], CloseReason[]>();
  for (const r of reasons) map.set(r.kind, [...(map.get(r.kind) ?? []), r]);
  return [...map.entries()];
}

function ReasonGroup({
  kind,
  reasons,
  accepted,
  editable,
  onChange,
}: {
  kind: CloseReason["kind"];
  reasons: CloseReason[];
  accepted: Record<string, string>;
  editable: boolean;
  onChange: (keys: string[], value: string | null) => void;
}) {
  const [all, setAll] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const shown = all ? reasons : reasons.slice(0, GROUP_PREVIEW);
  const acceptable = reasons[0]?.acceptable ?? false;
  const keys = reasons.map((r) => r.key);
  const shared = keys.every((k) => accepted[k] !== undefined) ? accepted[keys[0]!] : undefined;
  return (
    <section
      role="listitem"
      id={`week-reason-${kind}`}
      className="min-w-0 scroll-mt-24"
      aria-label={`${KIND_TITLE[kind]}: ${reasons.length}`}
    >
      {reasons.length > 1 ? (
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h4 className="type-label text-ink">
            {KIND_TITLE[kind]} <span className="text-ink-3 tnum">{reasons.length}</span>
          </h4>
          {acceptable && editable && shared === undefined && !groupOpen ? (
            <button
              type="button"
              className="min-h-11 type-label underline underline-offset-4 focus-ring lg:min-h-control-sm"
              onClick={() => setGroupOpen(true)}
            >
              Принять все {reasons.length} как есть
            </button>
          ) : null}
        </div>
      ) : null}
      {reasons.length > 1 && (groupOpen || shared !== undefined) ? (
        <div className="mb-2 mono-inset">
          <AcceptReason
            label={`Причина для всех ${reasons.length}`}
            placeholder="Например, бригады работали по другому графику"
            saved={shared}
            editable={editable}
            onSave={(text) => {
              onChange(keys, text);
              setGroupOpen(false);
            }}
            onDrop={() => {
              onChange(keys, null);
              setGroupOpen(false);
            }}
          />
        </div>
      ) : null}
      <ul className="flex flex-col divide-y divide-line">
        {shown.map((reason) => (
          <ReasonRow
            key={reason.key}
            reason={reason}
            value={accepted[reason.key]}
            editable={editable && (reasons.length === 1 || (shared === undefined && !groupOpen))}
            onChange={(text) => onChange([reason.key], text)}
          />
        ))}
      </ul>
      {reasons.length > GROUP_PREVIEW ? (
        <button
          type="button"
          className="min-h-11 type-label text-ink-2 underline underline-offset-4 focus-ring lg:min-h-control-sm"
          onClick={() => setAll(!all)}
        >
          {all ? "Свернуть" : `Показать все ${reasons.length}`}
        </button>
      ) : null}
    </section>
  );
}

function ReasonRow({
  reason,
  value,
  editable,
  onChange,
}: {
  reason: CloseReason;
  value: string | undefined;
  editable: boolean;
  onChange: (value: string | null) => void;
}) {
  const first = reason.entryIds[0];
  const [open, setOpen] = useState(false);
  return (
    <li className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 type-small text-ink">{reason.text}</span>
        {first ? (
          <Link
            to="/gas/moderation"
            search={{ open: first }}
            className="inline-flex min-h-11 items-center type-label underline underline-offset-4 focus-ring lg:min-h-control-sm"
          >
            Открыть
          </Link>
        ) : null}
      </div>
      {!reason.acceptable ? (
        <span className="type-small text-ink-3">
          Решается в «Проверке»: принять как есть нельзя
        </span>
      ) : editable && value === undefined && !open ? (
        <button
          type="button"
          className="min-h-11 self-start type-label text-ink-2 underline underline-offset-4 focus-ring lg:min-h-control-sm"
          onClick={() => setOpen(true)}
        >
          Принять как есть
        </button>
      ) : open || value !== undefined ? (
        <AcceptReason
          label="Причина"
          placeholder="Например, бригада была на другом объекте"
          saved={value}
          editable={editable}
          onSave={(text) => {
            onChange(text);
            setOpen(false);
          }}
          onDrop={() => {
            onChange(null);
            setOpen(false);
          }}
        />
      ) : null}
    </li>
  );
}

/**
 * «Принять как есть» с причиной (проверка 04.12): причина вводится и подтверждается кнопкой
 * «Принять», а не принимается с первой буквы. Ошибка видна только после попытки без причины.
 * Принятое — строкой «Принято как есть: …» с «Изменить» и «Не принимать»
 */
function AcceptReason({
  label,
  placeholder,
  saved,
  editable,
  onSave,
  onDrop,
}: {
  label: string;
  placeholder: string;
  /** Сохранённая причина; undefined — ещё не принято */
  saved: string | undefined;
  editable: boolean;
  onSave: (text: string) => void;
  onDrop: () => void;
}) {
  const done = saved !== undefined && saved.trim() !== "";
  const [editing, setEditing] = useState(!done);
  const [text, setText] = useState(saved ?? "");
  const [tried, setTried] = useState(false);
  if (done && !editing)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 type-small text-ink-2">Принято как есть: {saved}</span>
        {editable ? (
          <>
            <Button variant="quiet" onClick={() => setEditing(true)}>
              Изменить
            </Button>
            <Button variant="quiet" onClick={onDrop}>
              Не принимать
            </Button>
          </>
        ) : null}
      </div>
    );
  const save = () => {
    if (!text.trim()) {
      setTried(true);
      return;
    }
    onSave(text.trim());
    setEditing(false);
  };
  return (
    <form
      className="flex flex-col gap-2 lg:flex-row lg:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <FormField label={label} error={tried && !text.trim() ? "Напишите причину" : null}>
        {(props) => (
          <input
            {...props}
            autoFocus
            className="mono-input focus-ring lg:min-w-96"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={placeholder}
          />
        )}
      </FormField>
      <div className="flex gap-2">
        <Button type="submit">Принять</Button>
        <Button
          type="button"
          variant="quiet"
          onClick={() => {
            if (done) {
              setText(saved ?? "");
              setEditing(false);
            } else onDrop();
          }}
        >
          Отмена
        </Button>
      </div>
    </form>
  );
}

function VersionRow({ version }: { version: PeriodVersion }) {
  const exportWeek = useWeekExport();
  const checksum = versionChecksum(version.entries);
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2 type-text font-medium">
          v{version.version}
          {version.reopenedAt ? (
            <StatusChip tone="neutral">Переоткрыта</StatusChip>
          ) : (
            <StatusChip tone="up">Действует</StatusChip>
          )}
        </span>
        <span className="type-small text-ink-3">
          Закрыта {stamp(version.closedAt)} · {fmtRub(version.totals.accruedRub)} · записей{" "}
          {version.totals.count}
          {version.accepted.length ? ` · принято как есть: ${version.accepted.length}` : ""}
        </span>
        <span className="type-small text-ink-3 tnum" data-testid={`checksum-v${version.version}`}>
          Контрольная сумма записей: {checksum}
        </span>
        {version.reopenReason ? (
          <span className="type-small text-ink-2">
            Переоткрыта {stamp(version.reopenedAt!)}: {version.reopenReason}
          </span>
        ) : null}
      </div>
      <Button
        variant="secondary"
        onClick={async () => {
          try {
            const name = await exportWeek("approved", version.version);
            toast.success(`Файл версии выгружен: ${name}`);
          } catch {
            toast.error("Не удалось выгрузить файл версии. Повторите.");
          }
        }}
      >
        <Download aria-hidden />
        Скачать файл v{version.version}
      </Button>
    </li>
  );
}
