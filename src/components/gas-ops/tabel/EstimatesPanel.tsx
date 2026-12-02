/**
 * «Сметы» в табеле (обратная связь 02.12): управление сметами объектов недели, не уходя
 * из табеля. У каждого объекта статус сметы и сумма, следующий шаг кнопкой: загрузить,
 * подтвердить (суммы табеля пересчитываются сразу), открыть разбор, удалить неподтверждённую.
 * Обратный путь — «Показать в табеле» в разборе сметы. Деньги решает человек: подтверждение
 * той же командой, что на странице смет.
 */
import { Link } from "@tanstack/react-router";
import { FileSpreadsheet, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/kit/status";
import { SearchBar } from "@/components/ui/kit/controls";
import { notify } from "@/components/ui/kit/toast";
import { AdaptiveSheet } from "@/components/gas-ops/AdaptiveSheet";
import { EstimateFlowButton } from "@/components/gas-ops/estimates/EstimateFlow";
import { fmtRub, useGasActor } from "@/api/gas-ops";
import {
  canConfirmVersion,
  recalcNote,
  useGasEstimateActions,
  useGasWorkCost,
  workCostOfVersion,
  type EstimateVersion,
  type WorkCostRow,
} from "@/api/gas-estimates";
import { useEstimateRemoval, useGasCleanup } from "@/api/gas-cleanup";
import { toast } from "@/lib/toast";
import { plural } from "@/lib/format";

/** Объекты, что есть в табеле недели: строки адресов `…/obj-<id>` */
export function tabelObjectIds(rowIds: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const id of rowIds) {
    const match = /\/obj-([^/]+)$/.exec(id);
    if (match) ids.add(match[1]!);
  }
  return [...ids];
}

export function EstimatesButton({ objectIds }: { objectIds: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const { rows } = useGasWorkCost();
  const week = useMemo(() => {
    const wanted = new Set(objectIds);
    return rows.filter((r) => wanted.has(r.object.id));
  }, [rows, objectIds]);
  const missing = week.filter((r) => !r.confirmed).length;
  return (
    <>
      {/* Значком со счётчиком: панель табеля остаётся одной строкой на 1440 (ADR-081) */}
      <Button
        variant="outline"
        size="icon"
        className="relative"
        onClick={() => setOpen(true)}
        data-testid="tabel-estimates-open"
        aria-label={missing ? `Сметы, без подтверждённой: ${missing}` : "Сметы объектов недели"}
        title={missing ? `Сметы: без подтверждённой ${missing}` : "Сметы объектов недели"}
      >
        <FileSpreadsheet aria-hidden />
        {missing ? (
          <span className="absolute -end-1 -top-1 grid h-5 min-w-5 place-items-center rounded-pill bg-warn-bg px-1 type-small text-warn tnum">
            {missing}
          </span>
        ) : null}
      </Button>
      <AdaptiveSheet
        open={open}
        onOpenChange={setOpen}
        id="tabel-estimates"
        title="Сметы в табеле"
        description="Подтверждённая смета даёт суммы в табеле. Без неё в ячейке значок «нет сметы»"
      >
        <EstimatesList rows={week} />
      </AdaptiveSheet>
    </>
  );
}

type Show = "todo" | "all";

function EstimatesList({ rows }: { rows: WorkCostRow[] }) {
  const actor = useGasActor();
  const missing = rows.filter((r) => !r.confirmed).length;
  const [show, setShow] = useState<Show>(missing ? "todo" : "all");
  const [query, setQuery] = useState("");
  const text = query.trim().toLocaleLowerCase("ru");
  const listed = [...rows]
    .filter((r) => show === "all" || !r.confirmed || r.versions.some((v) => !v.confirmedAt))
    .filter(
      (r) =>
        !text ||
        r.object.label.toLocaleLowerCase("ru").includes(text) ||
        r.object.code.toLocaleLowerCase("ru").includes(text),
    )
    .sort(
      (a, b) =>
        Number(!!a.confirmed) - Number(!!b.confirmed) ||
        Number(!a.versions.length) - Number(!b.versions.length) ||
        a.object.code.localeCompare(b.object.code),
    );
  return (
    <div className="flex flex-col gap-block" data-testid="tabel-estimates">
      <p className="text-meta text-text-2">
        Объектов в табеле недели: {rows.length}.{" "}
        {missing
          ? `Без подтверждённой сметы: ${missing} ${plural(missing, "объект", "объекта", "объектов")}.`
          : "У всех объектов смета подтверждена."}
      </p>
      {actor.canManageEstimates ? <EstimateFlowButton className="self-start" /> : null}
      <SearchBar
        label="Поиск объекта"
        placeholder="Адрес или номер"
        value={query}
        onChange={setQuery}
      />
      <div role="tablist" aria-label="Какие объекты показать" className="seg self-start">
        {(
          [
            ["todo", "Нужно действие"],
            ["all", "Все"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={show === value}
            onClick={() => setShow(value)}
            className="seg-item focus-ring"
          >
            {label}
          </button>
        ))}
      </div>
      {listed.length === 0 ? (
        <p className="text-body text-text-3">
          {rows.length === 0 ? "В табеле этой недели ещё нет объектов." : "Ничего не нашлось."}
        </p>
      ) : (
        <ul className="surface-1 overflow-hidden [&>li+li]:border-t [&>li+li]:border-line">
          {listed.map((row) => (
            <li key={row.object.id}>
              <EstimateRow row={row} canManage={actor.canManageEstimates} />
            </li>
          ))}
        </ul>
      )}
      <Link to="/gas/estimates" className="self-start text-meta text-text-2 underline focus-ring">
        Все сметы и правило стоимости
      </Link>
    </div>
  );
}

function EstimateRow({ row, canManage }: { row: WorkCostRow; canManage: boolean }) {
  const actions = useGasEstimateActions();
  const [busy, setBusy] = useState(false);
  const pending = row.versions.find((v) => v.confirmedAt === null) ?? null;
  const latest = pending ?? row.confirmed;
  const manual = row.estimate?.origin === "manual" && row.estimate.status !== "missing";

  const confirm = async (version: EstimateVersion) => {
    setBusy(true);
    const result = await actions.confirm(version.id);
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    const v = result.value;
    notify(
      `Смета ${row.object.code} подтверждена: ${fmtRub(v.estimate.amountRub)}. ${recalcNote({
        changed: v.changedEntries,
        waiting: v.waitingEntries,
        locked: v.lockedEntries,
        kept: v.keptEntries,
      })}`,
    );
  };

  const status = row.confirmed
    ? { tone: "ok" as const, text: `Подтверждена, версия ${row.confirmed.version}` }
    : manual
      ? { tone: "info" as const, text: "Сумма вручную" }
      : pending
        ? { tone: "decide" as const, text: "Ждёт подтверждения" }
        : { tone: "decide" as const, text: "Нет сметы" };
  const amount = row.costRub ?? (manual ? row.estimate!.amountRub : null);
  const candidate = pending ? workCostOfVersion(pending, row.rule) : null;
  const ready = pending ? canConfirmVersion(pending) : null;

  return (
    <div className="flex flex-col gap-2 px-row py-row" data-testid="tabel-estimate-row">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-body-strong" title={row.object.label}>
            {row.object.code} · {row.object.label}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-meta text-text-3">
            <Chip tone={status.tone}>{status.text}</Chip>
            {pending && row.confirmed ? <span>новая версия {pending.version} ждёт</span> : null}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-body-strong tnum">
            {amount !== null ? (
              fmtRub(amount)
            ) : (
              <span className="inline-flex items-center gap-1 font-normal text-warn">
                <TriangleAlert aria-hidden className="size-4" /> нет суммы
              </span>
            )}
          </p>
          {candidate !== null ? (
            <p className="text-meta text-text-3 tnum">кандидат {fmtRub(candidate)}</p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {canManage && pending && ready?.ok ? (
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            loadingText="Подтверждаю..."
            onClick={() => void confirm(pending)}
            data-testid="tabel-estimate-confirm"
          >
            Подтвердить и в табель
          </Button>
        ) : null}
        {latest ? (
          <Button asChild variant={pending && !ready?.ok ? "primary" : "secondary"} size="sm">
            <Link
              to="/gas/estimates"
              search={{ open: latest.id }}
              data-testid="tabel-estimate-open"
            >
              {pending && !ready?.ok ? "Проверить смету" : "Открыть смету"}
            </Link>
          </Button>
        ) : null}
        {canManage && !latest && !manual ? (
          <EstimateFlowButton
            label="Загрузить смету"
            variant="secondary"
            size="sm"
            testId="tabel-estimate-upload"
          />
        ) : null}
        {canManage && pending ? <RemovePending version={pending} code={row.object.code} /> : null}
      </div>
      {pending && ready && !ready.ok ? <p className="text-meta text-warn">{ready.reason}</p> : null}
    </div>
  );
}

/** Убрать неподтверждённую версию: суммы табеля не меняются, они от подтверждённой */
function RemovePending({ version, code }: { version: EstimateVersion; code: string }) {
  const removal = useEstimateRemoval(version.id);
  const cleanup = useGasCleanup();
  const [ask, setAsk] = useState(false);
  if (!removal.ok) return null;
  return ask ? (
    <>
      <Button
        variant="destructive"
        size="sm"
        onClick={async () => {
          const result = await cleanup.deleteEstimate(version.id);
          setAsk(false);
          if (result.ok) notify(`Неподтверждённая смета ${code} удалена`);
          else toast.error(result.message);
        }}
        data-testid="tabel-estimate-delete-yes"
      >
        Да, удалить
      </Button>
      <Button variant="quiet" size="sm" onClick={() => setAsk(false)}>
        Отмена
      </Button>
    </>
  ) : (
    <Button variant="quiet" size="sm" onClick={() => setAsk(true)}>
      Удалить версию
    </Button>
  );
}
