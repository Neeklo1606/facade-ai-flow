import { completePageHead } from "@/lib/page-head";
import { DirectoryTabs } from "@/components/gas-ops/directory/DirectoryTabs";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, Check, Download, Plus, Table2, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/kit/field";
import { ListRow } from "@/components/ui/kit/list";
import { PickerSheet, Sheet, SidePanel } from "@/components/ui/kit/sheet";
import { useIsDesktop } from "@/components/gas-ops/review/use-layout";
import { Chip } from "@/components/ui/kit/status";
import { notify } from "@/components/ui/kit/toast";
import { SourceMark } from "@/components/gas-ops/marks";
import { fmtRub, useGasActions, useGasActor, useGasDirectory } from "@/api/gas-ops";
import {
  ESTIMATE_FORMAT_LABEL,
  PARSE_STATUS_LABEL,
  RULE_STATUS_LABEL,
  estimateVersionView,
  formulaOf,
  normText,
  recalcNote,
  ESTIMATE_TEMPLATE,
  downloadTemplate,
  suggestEstimateObject,
  useGasEstimateActions,
  useGasWorkCost,
  canConfirmVersion,
  correctionOf,
  type CostRule,
  type EstimateVersion,
  type TotalKey,
  type WorkCostRow,
} from "@/api/gas-estimates";
import { toast } from "@/lib/toast";
import { ImportWizard, type WizardState } from "@/components/gas-ops/import/ImportWizard";
import { RuleBuilder } from "@/components/gas-ops/estimates/RuleBuilder";
import { FolderCard } from "@/components/gas-ops/estimates/FolderCard";
import { EstimateIntake } from "@/components/gas-ops/estimates/EstimateIntake";
import { EstimateFlowButton } from "@/components/gas-ops/estimates/EstimateFlow";
import { CenterDialog } from "@/components/gas-ops/CenterDialog";
import { showYandexFolder } from "@/api/config";
import { useEstimateFolder } from "@/api/gas-folder";
import { plural } from "@/lib/format";
import { EditableAmount } from "@/components/gas-ops/estimates/EditableAmount";
import { FilterChip, FilterRow } from "@/components/gas-ops/filters/FilterChip";
import { SearchBar } from "@/components/ui/kit/controls";
import { cn } from "@/lib/utils";
import { useEstimateRemoval, useGasCleanup } from "@/api/gas-cleanup";
import {
  classifySections,
  workTextOf,
  ESTIMATE_KIND_LABEL,
  SECTION_ROLE_LABEL,
  useEstimateIntake,
  useKeepEstimateSource,
  type ObjectDraft,
} from "@/api/gas-estimate-intake";
import { DeleteConfirm } from "@/components/gas-ops/cleanup/DeleteConfirm";

/**
 * Стоимость работ и сметы (ADR-053; вид ADR-052). Файл сметы читается в браузере и не уходит
 * на сервер: итоги достаются по строкам с номерами, расхождения показываются, а не прячутся.
 * Стоимость объекта — из последней подтверждённой версии по правилу состава. Объекты без
 * сметы (котлы) — ручной ввод с комментарием.
 */
export const Route = createFileRoute("/gas/estimates")({
  validateSearch: (search: Record<string, unknown>): { open?: string } =>
    typeof search["open"] === "string" ? { open: search["open"] } : {},
  head: () =>
    completePageHead(
      { meta: [{ title: "Стоимость работ · Учёт выработки бригад" }] },
      "Стоимость работ · Учёт выработки бригад",
      "Стоимость работ из смет заказчика: разбор файла, правило состава, версии и ручной ввод.",
    ),
  component: EstimatesPage,
});

function EstimatesPage() {
  const { rows, unlinked, companyRule, versions, latestUploaded } = useGasWorkCost();
  const actor = useGasActor();
  const canManageRules = actor.role === "manager" || actor.isAdmin;
  const actions = useGasActions();
  const estimateActions = useGasEstimateActions();
  const keepSource = useKeepEstimateSource();
  const directory = useGasDirectory();
  const folder = useEstimateFolder();
  const [upload, setUpload] = useState(false);
  const [vat, setVat] = useState(false);
  const { open: openParam } = Route.useSearch();
  const [openId, setOpenId] = useState<string | null>(openParam ?? null);
  useEffect(() => setOpenId(openParam ?? null), [openParam]);
  const [suggestions, setSuggestions] = useState<Record<string, string | null>>({});
  const [manual, setManual] = useState(false);
  const [objectId, setObjectId] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [query, setQuery] = useState("");
  const [has, setHas] = useState("all");
  // Конструктор правила (F2): компании или объекта, пример на смете версии
  const [builder, setBuilder] = useState<{
    objectId: string | null;
    versionId: string | null;
  } | null>(null);
  // Разбор с поправками мастера: лист, колонка сумм, строка начала (ADR-061, 12)
  const parsedOf = (state: WizardState) =>
    state.tools.parseEstimateWorkbook(state.sheets, {
      sheet: state.sheets[state.sheetIndex]?.name ?? null,
      amountCol: state.map["amount"] ?? null,
      fromRow: state.headerRow + 1,
    });

  const value = Number(amount.replace(/[\s\u00a0]/g, "").replace(",", "."));
  const amountError = !amount.trim()
    ? "Укажите сумму"
    : !Number.isFinite(value) || value <= 0
      ? "Сумма числом больше нуля"
      : null;
  const noteError = note.trim() ? null : "Напишите, откуда сумма";
  const opened = versions.find((v) => v.id === openId) ?? null;
  const pending = versions.filter((v) => v.confirmedAt === null);
  const text = query.trim().toLowerCase();
  const listed = rows.filter(
    (r) =>
      (has === "all" || (has === "yes") === hasCost(r)) &&
      (!text ||
        r.object.label.toLowerCase().includes(text) ||
        r.object.code.toLowerCase().includes(text)),
  );
  const ruleOf = (objectIdOf: string | null): CostRule =>
    rows.find((r) => r.object.id === objectIdOf)?.rule ?? companyRule;

  const save = async () => {
    setTried(true);
    if (!objectId || amountError || noteError) return;
    const result = await actions.setEstimate({ objectId, amountRub: value, note: note.trim() });
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    notify(
      `Стоимость сохранена вручную: ${fmtRub(result.value.amountRub)}, версия ${result.value.version}`,
    );
    setAmount("");
    setNote("");
    setTried(false);
    setManual(false);
  };

  return (
    <div className="flex flex-col gap-block">
      <DirectoryTabs />
      {/* Первый шаг — загрузка сметы мастером (ADR-089): одна главная кнопка */}
      {actor.canManageEstimates ? (
        <section className="surface-1 flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between lg:p-5">
          <div className="min-w-0">
            <h2 className="text-heading">Загрузить смету</h2>
            <p className="mt-1 text-meta text-text-2">
              По шагам: файл → проверка значений → объект → бригады → стоимость. Можно вернуться на
              любой шаг.
            </p>
          </div>
          <EstimateFlowButton className="shrink-0 max-lg:w-full" />
        </section>
      ) : null}

      <EstimateIntake canUpload={actor.canManageEstimates} onOpenVersion={(id) => setOpenId(id)} />

      {actor.canManageEstimates ? (
        <div className="flex flex-wrap gap-2">
          {canManageRules ? (
            <Button
              variant="quiet"
              onClick={() => setManual(true)}
              data-testid="estimate-manual-open"
            >
              Ввести вручную
            </Button>
          ) : null}
          {/* Старый импорт с выбором листа и колонки: для смет нестандартной формы */}
          <Button variant="quiet" onClick={() => setUpload(true)} iconEnd={<Upload />}>
            Импорт по колонкам
          </Button>
          <Button
            variant="quiet"
            onClick={async () => {
              const done = await downloadTemplate(ESTIMATE_TEMPLATE, "Шаблон_сметы.xlsx");
              if (!done.ok) toast.error(done.message);
            }}
          >
            <Download aria-hidden />
            Скачать шаблон
          </Button>
        </div>
      ) : null}

      {showYandexFolder ? (
        <FolderCard
          status={folder.status}
          rows={folder.rows}
          summary={folder.summary}
          error={folder.error}
          loading={folder.loading}
          busy={folder.busy}
          pending={folder.pending}
          canFetch={actor.canManageEstimates}
          onRefresh={() => void folder.refresh()}
          onFetch={async () => {
            const done = await folder.fetchNew();
            const loaded = done.filter((d) => d.ok);
            const failed = done.filter((d) => !d.ok);
            setSuggestions((s) => ({
              ...s,
              ...Object.fromEntries(loaded.map((d) => [d.versionId!, d.suggestion])),
            }));
            if (loaded.length) {
              notify(
                `Забрано из папки: ${loaded.length} ${plural(loaded.length, "смета", "сметы", "смет")}. Ждут подтверждения`,
              );
            }
            for (const f of failed) toast.error(`${f.name}: ${f.message}`);
            return done;
          }}
        />
      ) : null}

      {pending.length > 0 ? (
        <section aria-labelledby="estimates-pending">
          <h2 id="estimates-pending" className="flex h-7 items-center text-meta text-text-3">
            Ждут подтверждения
          </h2>
          <ul className="surface-1 overflow-hidden [&>li+li]:border-t [&>li+li]:border-line">
            {pending.map((v) => {
              const linked = rows.find((r) => r.object.id === v.objectId)?.object ?? null;
              const view = estimateVersionView(v, ruleOf(v.objectId));
              return (
                <li key={v.id}>
                  <ListRow
                    title={linked ? `${linked.code} · ${linked.label}` : "Смета без объекта"}
                    meta={
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span
                          aria-hidden
                          className={cn(
                            "size-2 shrink-0 rounded-full",
                            v.parseStatus === "parsed" ? "bg-info" : "bg-warn",
                          )}
                        />
                        <span className="truncate">
                          {PARSE_STATUS_LABEL[v.parseStatus]} · версия {v.version}
                        </span>
                      </span>
                    }
                    value={view.costRub !== null ? fmtRub(view.costRub) : "нет итога"}
                    valueMeta="кандидат"
                    onClick={() => setOpenId(v.id)}
                    data-testid="estimate-pending"
                  />
                  {actor.canManageEstimates ? (
                    <PendingActions version={v} onOpen={() => setOpenId(v.id)} />
                  ) : null}
                </li>
              );
            })}
          </ul>
          {unlinked.length > 0 ? (
            <p className="mt-1 text-meta text-text-3">
              Смет без объекта: {unlinked.length}. Откройте и привяжите к объекту справочника.
            </p>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="estimates-list">
        <h2 id="estimates-list" className="flex h-7 items-center text-meta text-text-3">
          Объекты и стоимость работ
        </h2>
        <div className="mb-2 flex flex-col gap-2 md:flex-row md:items-center">
          <SearchBar
            className="min-w-0 md:w-80"
            label="Поиск объекта"
            placeholder="Адрес или номер"
            value={query}
            onChange={setQuery}
          />
          <FilterRow active={Number(has !== "all")} onReset={() => setHas("all")}>
            <FilterChip
              label="Стоимость"
              value={has}
              onChange={setHas}
              options={[
                {
                  value: "yes",
                  label: "Есть стоимость",
                  hint: String(rows.filter((r) => hasCost(r)).length),
                },
                {
                  value: "no",
                  label: "Нет сметы",
                  hint: String(rows.filter((r) => !hasCost(r)).length),
                },
              ]}
            />
          </FilterRow>
        </div>
        {listed.length === 0 ? (
          <p className="surface-1 px-row py-6 text-center text-body text-text-3">
            Ничего не нашлось. Сбросьте поиск или фильтр.
          </p>
        ) : null}
        <ul className="surface-1 overflow-hidden empty:hidden [&>li+li]:border-t [&>li+li]:border-line">
          {listed.map((row) => (
            <li key={row.object.id}>
              <ObjectRow
                row={row}
                onOpen={
                  row.versions.length
                    ? () => setOpenId(row.versions[0]!.id)
                    : actor.canManageEstimates
                      ? () => setUpload(true)
                      : undefined
                }
              />
            </li>
          ))}
        </ul>
      </section>

      {/* Правило стоимости — после смет: к нему приходят, когда смета уже загружена */}
      <RuleCard
        formula={formulaOf(companyRule)}
        status={companyRule.status}
        revision={companyRule.revision ?? 1}
        canConfirm={canManageRules}
        onSetup={() => setBuilder({ objectId: null, versionId: null })}
        onConfirm={async () => {
          const result = await estimateActions.confirmRule({
            objectId: null,
            terms: companyRule.terms,
          });
          if (result.ok) notify("Правило подтверждено для компании и записано в журнал");
          else toast.error(result.message);
        }}
      />

      <ImportWizard
        open={upload}
        onOpenChange={setUpload}
        id="estimate-upload"
        title="Загрузить смету"
        description="ГРАНД-Смета или ресурсная смета 14 граф, xlsx или xls"
        fileTestId="estimate-file"
        fields={[{ key: "amount", label: "Суммы (всего в текущем уровне цен)", required: true }]}
        template={{ fileName: "Шаблон_сметы.xlsx", rows: ESTIMATE_TEMPLATE }}
        defaultSheet={(tools, sheets) => {
          const best = tools.parseEstimateWorkbook(sheets).sheet;
          return Math.max(
            0,
            sheets.findIndex((sheet) => sheet.name === best),
          );
        }}
        detect={(tools, grid) => {
          const col = tools.detectAmountCol(grid);
          // Строка заголовка — та, где подпись колонки сумм; без формы — первая строка
          const headerRow =
            col === null
              ? 0
              : Math.max(
                  0,
                  grid.findIndex((row) => typeof row[col] === "string"),
                );
          const parsed = tools.parseEstimateGrid(grid);
          setVat(tools.guessVatIncluded(parsed));
          return { headerRow, map: { amount: col } };
        }}
        options={
          <div role="radiogroup" aria-label="Цены в смете" className="flex flex-wrap gap-2">
            {(
              [
                [false, "Цены без НДС"],
                [true, "Цены с НДС"],
              ] as const
            ).map(([value, text]) => (
              <button
                key={text}
                type="button"
                role="radio"
                aria-checked={vat === value}
                onClick={() => setVat(value)}
                className={`inline-flex min-h-11 items-center rounded-full px-4 text-body focus-ring ${
                  vat === value ? "bg-pill text-pill-text" : "bg-surface-2 text-text"
                }`}
              >
                {text}
              </button>
            ))}
          </div>
        }
        recognized={(state) => parsedOf(state).format !== null}
        evaluate={(state) => {
          const parsed = parsedOf(state);
          const total = parsed.totals.total;
          const withoutVat = parsed.totals.withoutVat;
          return {
            check: state.tools.estimateCheck(parsed, vat),
            canApply: parsed.format !== null,
            preview: (
              <div className="flex flex-col gap-1 text-meta text-text-2 tnum">
                <p className="text-body text-text">
                  {parsed.format ? ESTIMATE_FORMAT_LABEL[parsed.format] : "Форма не распознана"}
                  {parsed.sheet ? ` · лист «${parsed.sheet}»` : ""}
                </p>
                {withoutVat ? (
                  <p>
                    Итог без НДС: {fmtRub(withoutVat.kopecks / 100)}, строка {withoutVat.row}
                  </p>
                ) : null}
                {total ? (
                  <p>
                    ВСЕГО по смете: {fmtRub(total.kopecks / 100)}, строка {total.row}
                  </p>
                ) : null}
                <p>Разделов: {parsed.sections.length}</p>
                {parsed.extras.length ? (
                  <p>
                    Ниже «ВСЕГО по смете»:{" "}
                    {parsed.extras
                      .map((e) => `${e.label} ${fmtRub(e.kopecks / 100)}, строка ${e.row}`)
                      .join("; ")}
                    . Взять в стоимость можно в правиле.
                  </p>
                ) : null}
                <p className="text-text">
                  Добавится версия сметы. Стоимость работ по правилу будет кандидатом с меткой
                  «требует подтверждения»: её подтверждает менеджер.
                </p>
              </div>
            ),
          };
        }}
        onApply={async (state) => {
          const parsed = parsedOf(state);
          const added = await estimateActions.addVersion({
            parsed,
            fileName: state.fileName,
            objectId: null,
          });
          if (!added.ok) {
            toast.error(added.message);
            return false;
          }
          // Рабочий контур: исходник ложится в хранилище; отказ виден, версия остаётся
          if (state.file) {
            const kept = await keepSource(added.value.id, state.file);
            if (!kept.ok) toast.error(`Исходный файл не сохранён: ${kept.reason}`);
          }
          const suggestion = await suggestEstimateObject(state.fileName, directory.objects);
          setSuggestions((s) => ({ ...s, [added.value.id]: suggestion }));
          setOpenId(added.value.id);
          notify(`Смета загружена: версия ${added.value.version}`, {
            undo: () => {
              setOpenId(null);
              void estimateActions.discard(added.value.id);
            },
          });
          return true;
        }}
      />

      {opened ? (
        <VersionSheet
          version={opened}
          suggestion={suggestions[opened.id] ?? null}
          rule={ruleOf(opened.objectId)}
          canManage={actor.canManageEstimates}
          canManageRules={canManageRules}
          onClose={() => setOpenId(null)}
          onManual={() => {
            setOpenId(null);
            setManual(true);
          }}
          onRule={(objectIdOf) => {
            setOpenId(null);
            setBuilder({ objectId: objectIdOf, versionId: opened.id });
          }}
        />
      ) : null}

      {builder ? (
        <RuleBuilder
          key={`${builder.objectId ?? "company"}-${builder.versionId ?? ""}`}
          objectId={builder.objectId}
          objectLabel={(() => {
            const o = directory.objects.find((x) => x.id === builder.objectId);
            return o ? `${o.code} · ${o.label}` : null;
          })()}
          rule={builder.objectId ? ruleOf(builder.objectId) : companyRule}
          companyRule={companyRule}
          example={versions.find((v) => v.id === builder.versionId) ?? latestUploaded}
          onClose={() => setBuilder(null)}
        />
      ) : null}

      <CenterDialog
        open={manual}
        onOpenChange={setManual}
        testId="estimate-manual"
        title="Ручной ввод стоимости"
        description="Для объектов без сметы: котлы и мелкие работы"
        footer={
          <>
            <Button variant="secondary" onClick={() => setManual(false)}>
              Отмена
            </Button>
            <Button
              variant="primary"
              onClick={() => void save()}
              data-testid="estimate-manual-save"
            >
              Сохранить
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-block">
          <label className="flex flex-col gap-1">
            <span className="text-meta text-text-2">Объект</span>
            <select
              value={objectId ?? ""}
              onChange={(e) => setObjectId(e.target.value || null)}
              className={cn(
                "h-btn w-full rounded-control border border-field-line bg-panel-2 px-3 text-body",
                tried && !objectId && "border-danger",
              )}
              data-testid="estimate-manual-object"
            >
              <option value="">Выберите объект</option>
              {directory.objects.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} · {o.label}
                </option>
              ))}
            </select>
          </label>
          {tried && !objectId ? (
            <p role="alert" className="text-meta text-danger">
              Выберите объект
            </p>
          ) : null}
          <Field
            label="Стоимость работ"
            value={amount}
            onChange={setAmount}
            inputMode="decimal"
            placeholder="14 700"
            unit="₽"
            error={amountError}
            showError={tried}
          />
          <Field
            label="Комментарий"
            value={note}
            onChange={setNote}
            placeholder="Откуда сумма: договор, прайс, согласование"
            error={noteError}
            showError={tried}
          />
          <p className="text-meta text-text-3">
            Источник «вручную». Сохранение создаёт новую версию стоимости, пересчитывает
            неподтверждённые записи объекта и пишется в журнал действий.
          </p>
        </div>
      </CenterDialog>
    </div>
  );
}

/** Правило состава стоимости работ: формула словами и статус согласования */
function RuleCard({
  formula,
  status,
  revision,
  canConfirm,
  onSetup,
  onConfirm,
}: {
  formula: string;
  status: CostRule["status"];
  revision: number;
  canConfirm: boolean;
  onSetup: () => void;
  onConfirm: () => void;
}) {
  return (
    // Телефон (ADR-082): правило — справка, а не первый экран; уходит под загрузку и список смет
    <section
      aria-labelledby="cost-rule"
      className="surface-1 flex flex-col gap-2 p-card max-lg:order-1"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="cost-rule" className="text-body-strong lg:text-heading">
          Стоимость работ для выработки
        </h2>
        <Chip tone={status === "confirmed" ? "ok" : "decide"}>{RULE_STATUS_LABEL[status]}</Chip>
        <span className="text-meta text-text-3 tnum">редакция {revision}</span>
      </div>
      <p className="text-body" data-testid="cost-rule-formula">
        {formula}
      </p>
      <p className="text-meta text-text-3 max-lg:hidden">
        Правило подтверждает сметчик или менеджер один раз на компанию, для отдельного объекта его
        можно переопределить в шторке сметы. Какие строки входят, решает заказчик в «Настроить».
      </p>
      {canConfirm ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={onSetup}>
            Настроить
          </Button>
          {status !== "confirmed" ? (
            <Button variant="secondary" size="sm" onClick={onConfirm}>
              Подтвердить правило
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

const ESTIMATE_STATUS: Record<string, { word: string; dot: string }> = {
  confirmed: { word: "Подтверждена", dot: "bg-ok" },
  "manual-pending": { word: "Ждёт подтверждения", dot: "bg-warn" },
  missing: { word: "Нет сметы", dot: "bg-text-3" },
};

/**
 * Действия прямо в «Ждут подтверждения» (обратная связь 02.12): следующий шаг смет у строки,
 * а не в разделе объектов. Деньги подтверждаются той же командой, что в разборе версии
 */
function PendingActions({ version, onOpen }: { version: EstimateVersion; onOpen: () => void }) {
  const estimateActions = useGasEstimateActions();
  const [busy, setBusy] = useState(false);
  const needsReview = version.parseStatus === "needs-review" && !version.issuesReviewedBy;
  const ready = canConfirmVersion(version);

  const review = async () => {
    setBusy(true);
    const result = await estimateActions.reviewIssues(version.id);
    setBusy(false);
    if (result.ok) notify("Замечания отмечены проверенными. Смету можно подтвердить");
    else toast.error(result.message);
  };

  const confirm = async () => {
    setBusy(true);
    const result = await estimateActions.confirm(version.id);
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    const { estimate, changedEntries, waitingEntries, lockedEntries, keptEntries } = result.value;
    notify(
      `Смета подтверждена: ${fmtRub(estimate.amountRub)}. ${recalcNote({
        changed: changedEntries,
        waiting: waitingEntries,
        locked: lockedEntries,
        kept: keptEntries,
      })}`,
    );
  };

  return (
    <div
      className="flex flex-wrap items-center gap-2 px-row pb-row"
      data-testid="estimate-pending-actions"
    >
      {!version.objectId ? (
        <Button variant="secondary" size="sm" onClick={onOpen}>
          Выбрать или создать объект
        </Button>
      ) : needsReview ? (
        <>
          <Button
            variant="secondary"
            size="sm"
            loading={busy}
            onClick={() => void review()}
            data-testid="estimate-pending-review"
          >
            <Check aria-hidden />
            Замечания проверены
          </Button>
          <Button variant="quiet" size="sm" onClick={onOpen}>
            Посмотреть замечания
          </Button>
        </>
      ) : ready.ok ? (
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          loadingText="Подтверждаю..."
          onClick={() => void confirm()}
          data-testid="estimate-pending-confirm"
        >
          Подтвердить
        </Button>
      ) : (
        <span className="text-meta text-warn">{ready.reason}</span>
      )}
    </div>
  );
}

/** У объекта есть стоимость: подтверждённая смета или ручной ввод */
function hasCost(row: WorkCostRow): boolean {
  return !!row.estimate && row.estimate.status !== "missing";
}

function ObjectRow({ row, onOpen }: { row: WorkCostRow; onOpen?: (() => void) | undefined }) {
  const { object, estimate, confirmed, norm } = row;
  const ownRule = row.rule.objectId === object.id;
  const status = ESTIMATE_STATUS[estimate?.status ?? "missing"]!;
  const origin =
    estimate?.origin === "manual"
      ? "вручную"
      : confirmed
        ? `смета, версия ${confirmed.version}`
        : null;
  return (
    <ListRow
      {...(onOpen ? { onClick: onOpen } : {})}
      title={object.label}
      meta={
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", status.dot)} />
          <span className="truncate">
            {status.word} · {object.code}
            {origin ? ` · ${origin}` : ""}
            {ownRule ? " · своё правило" : ""}
            {normText(norm) ? ` · ${normText(norm)}` : ""}
          </span>
        </span>
      }
      value={
        !estimate || estimate.status === "missing" ? (
          <span className="font-normal text-warn">нет сметы</span>
        ) : (
          fmtRub(estimate.amountRub)
        )
      }
      valueMeta={estimate ? <SourceMark source={estimate.source} /> : undefined}
    />
  );
}

/** Разбор версии: статус, замечания со строками, итоги, разделы, привязка и подтверждение */
function VersionSheet({
  version,
  suggestion,
  rule,
  canManage,
  canManageRules,
  onClose,
  onManual,
  onRule,
}: {
  version: EstimateVersion;
  suggestion: string | null;
  rule: CostRule;
  canManage: boolean;
  canManageRules: boolean;
  onClose: () => void;
  onManual: () => void;
  /** Конструктор своего правила объекта (F2) */
  onRule: (objectId: string) => void;
}) {
  const directory = useGasDirectory();
  const estimateActions = useGasEstimateActions();
  const cleanup = useGasCleanup();
  const removal = useEstimateRemoval(version.id);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const intake = useEstimateIntake();
  // «Создать объект» прямо из разбора (обратная связь 02.12): поля из шапки сметы
  const [draft, setDraft] = useState<ObjectDraft | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const object = directory.objects.find((o) => o.id === version.objectId) ?? null;
  const suggested =
    !object && suggestion ? (directory.objects.find((o) => o.id === suggestion) ?? null) : null;
  const view = estimateVersionView(version, rule);
  const roles = classifySections(
    version.sections.map((x) => ({ key: String(x.row), title: x.title })),
    workTextOf(version.header),
  );
  const ready = view.ready;
  const confirmed = version.confirmedAt !== null;
  const ownRule = rule.objectId !== null && rule.objectId === version.objectId;
  const desktop = useIsDesktop();
  // Правка значений до подтверждения: то, о чём договорились с заказчиком (ADR-066)
  const editable = canManage && !confirmed;

  const link = async (id: string) => {
    const result = await estimateActions.link({ id: version.id, objectId: id });
    if (!result.ok) toast.error(result.message);
  };

  const startCreate = (name: string) => {
    const base = intake.cardOf(version.id, "payroll")?.draft;
    setCreateError(null);
    setDraft({
      label: name || base?.label || "",
      code: base?.code ?? "",
      settlement: base?.settlement ?? null,
      workType: base?.workType ?? null,
      address: base?.address ?? null,
      estimateNumber: base?.estimateNumber ?? null,
    });
  };

  const create = async () => {
    if (!draft) return;
    setBusy(true);
    const result = await intake.createObject(version.id, draft, "payroll");
    setBusy(false);
    if (!result.ok) {
      setCreateError(result.message);
      toast.error(result.message);
      return;
    }
    notify(`Объект ${result.value.code} создан, смета прикреплена`);
    setDraft(null);
  };

  const reviewIssues = async () => {
    const result = await estimateActions.reviewIssues(version.id);
    if (!result.ok) toast.error(result.message);
  };
  // Следующий шаг до подтверждения виден у самой кнопки «Подтвердить» (обратная связь 02.12)
  const needsReview =
    canManage && !confirmed && !version.issuesReviewedBy && version.parseStatus === "needs-review";

  const confirm = async () => {
    setBusy(true);
    const result = await estimateActions.confirm(version.id);
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    const { estimate, changedEntries, waitingEntries, lockedEntries, keptEntries, staleReports } =
      result.value;
    notify(
      `Смета подтверждена: ${fmtRub(estimate.amountRub)}. ${recalcNote({
        changed: changedEntries,
        waiting: waitingEntries,
        locked: lockedEntries,
        kept: keptEntries,
      })}${staleReports ? `, отчётов требует обновления: ${staleReports}` : ""}`,
    );
    onClose();
  };

  const footer =
    canManage && !confirmed ? (
      <div className="flex w-full flex-col gap-2">
        {!ready.ok ? (
          <p className="text-meta text-warn" data-testid="estimate-confirm-reason">
            {ready.reason}
          </p>
        ) : null}
        <div className="flex w-full flex-wrap gap-2">
          {needsReview ? (
            <Button
              variant="secondary"
              size="field"
              className="flex-1"
              onClick={() => void reviewIssues()}
              data-testid="estimate-review-footer"
            >
              Замечания проверены
            </Button>
          ) : null}
          <Button
            variant="primary"
            className="flex-1"
            size="field"
            disabled={!ready.ok}
            loading={busy}
            loadingText="Подтверждаю..."
            onClick={() => void confirm()}
            iconEnd={<ArrowRight />}
          >
            Подтвердить смету
          </Button>
        </div>
      </div>
    ) : undefined;
  const content = (
    <>
      <div className="flex flex-col gap-section" data-testid="estimate-parsed">
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone={version.parseStatus === "parsed" ? "ok" : "decide"}>
            {PARSE_STATUS_LABEL[version.parseStatus]}
          </Chip>
          {confirmed ? <Chip tone="sky">Подтверждена</Chip> : null}
          {version.issuesReviewedBy ? <Chip tone="info">Замечания проверены</Chip> : null}
        </div>

        {version.issues.length > 0 ? (
          <section aria-labelledby="estimate-issues" className="flex flex-col gap-2">
            <h3 id="estimate-issues" className="text-meta-strong text-text-2">
              Что проверить сметчику
            </h3>
            <ul className="flex flex-col gap-2">
              {version.issues.map((issue, i) => (
                <li key={i} className="rounded-control bg-warn-bg px-3 py-2 text-meta text-warn">
                  {issue.row ? <span className="tnum">Строка {issue.row}: </span> : null}
                  {issue.message}
                </li>
              ))}
            </ul>
            {canManage && !version.issuesReviewedBy && version.parseStatus === "needs-review" ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => void reviewIssues()}>
                  Замечания проверены
                </Button>
                <Button variant="quiet" size="sm" disabled={!canManageRules} onClick={onManual}>
                  Ввести сумму вручную
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}

        <section aria-labelledby="estimate-object" className="flex flex-col gap-2">
          <h3 id="estimate-object" className="text-meta-strong text-text-2">
            Объект
          </h3>
          {object ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-body">
                {object.code} · {object.label}
              </p>
              <Button asChild variant="quiet" size="sm">
                <Link to="/gas/tabel" search={{ q: object.label }} data-testid="estimate-to-tabel">
                  <Table2 aria-hidden />
                  Показать в табеле
                </Link>
              </Button>
            </div>
          ) : suggested ? (
            <>
              <p className="text-body">
                Похоже на {suggested.code} · {suggested.label}
              </p>
              <p className="text-meta text-text-3">
                Подсказка по имени файла. Подтвердите или выберите сами.
              </p>
            </>
          ) : (
            <p className="text-meta text-text-3">
              Объект по имени файла не определён: выберите из справочника.
            </p>
          )}
          {canManage && !confirmed ? (
            <div className="flex flex-wrap gap-2">
              {suggested ? (
                <Button variant="secondary" size="sm" onClick={() => void link(suggested.id)}>
                  Да, {suggested.code}
                </Button>
              ) : null}
              <Button variant="quiet" size="sm" onClick={() => setPicker(true)}>
                {object ? "Сменить объект" : "Выбрать объект"}
              </Button>
              {!object && !draft ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => startCreate("")}
                  data-testid="estimate-version-create-object"
                >
                  <Plus aria-hidden />
                  Создать объект
                </Button>
              ) : null}
            </div>
          ) : null}
          {draft && !object ? (
            <div
              className="flex flex-col gap-3 rounded-card border border-line-2 p-card"
              data-testid="estimate-version-create-form"
            >
              <p className="text-meta text-text-2">
                Новый объект появится в справочнике, смета прикрепится к нему.
              </p>
              <Field
                label="Адрес или название"
                value={draft.label}
                onChange={(label) => setDraft({ ...draft, label })}
                error={draft.label.trim() ? null : "Укажите адрес"}
                showError
              />
              <Field
                label="Номер объекта"
                value={draft.code}
                onChange={(code) => setDraft({ ...draft, code })}
                hint="По умолчанию номер сметы"
                error={draft.code.trim() ? null : "Укажите номер"}
                showError
              />
              <Field
                label="Вид работ"
                value={draft.workType ?? ""}
                onChange={(workType) => setDraft({ ...draft, workType: workType || null })}
              />
              {createError ? (
                <p role="alert" className="text-meta text-down">
                  {createError}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  loading={busy}
                  disabled={!draft.label.trim() || !draft.code.trim()}
                  onClick={() => void create()}
                  data-testid="estimate-version-create-confirm"
                >
                  Создать и прикрепить
                </Button>
                <Button variant="quiet" size="sm" onClick={() => setDraft(null)}>
                  Отмена
                </Button>
              </div>
            </div>
          ) : null}
        </section>

        <section aria-labelledby="estimate-totals">
          <h3 id="estimate-totals" className="text-meta-strong text-text-2">
            Итоги сметы
          </h3>
          <ul className="mt-1 divide-y divide-line">
            {view.totals.map((row) => {
              const target = { kind: "total", key: row.key as TotalKey } as const;
              return (
                <EditableAmount
                  key={row.key}
                  versionId={version.id}
                  target={target}
                  label={row.label}
                  row={row.row}
                  kopecks={version.totals[row.key as TotalKey]?.kopecks ?? 0}
                  correction={correctionOf(version, target)}
                  canEdit={editable}
                />
              );
            })}
          </ul>
        </section>

        {view.sections.length > 0 ? (
          <section aria-labelledby="estimate-sections">
            <h3 id="estimate-sections" className="text-meta-strong text-text-2">
              Разделы
            </h3>
            <p className="mt-0.5 text-meta text-text-3" data-testid="estimate-kind">
              {ESTIMATE_KIND_LABEL[roles.kind]}. Подсвечены разделы, которые идут в отчёт выработки.
            </p>
            <ul className="mt-1 divide-y divide-line">
              {version.sections.map((section, i) => {
                const target = { kind: "section", row: section.row } as const;
                const role = roles.sections[i]!;
                return (
                  <EditableAmount
                    key={section.row}
                    versionId={version.id}
                    target={target}
                    label={section.title}
                    row={section.row}
                    kopecks={section.kopecks}
                    correction={correctionOf(version, target)}
                    canEdit={editable}
                    highlight={role.report}
                    hint={role.note ?? SECTION_ROLE_LABEL[role.role]}
                  />
                );
              })}
            </ul>
            {view.sectionsNote ? (
              <p className="mt-1 text-meta text-text-3">{view.sectionsNote}</p>
            ) : null}
          </section>
        ) : null}

        {view.extras.length > 0 ? (
          <section aria-labelledby="estimate-extras">
            <h3 id="estimate-extras" className="text-meta-strong text-text-2">
              Ниже «ВСЕГО по смете»
            </h3>
            <ul className="mt-1 divide-y divide-line">
              {(version.extras ?? []).map((extra) => {
                const target = { kind: "extra", row: extra.row } as const;
                return (
                  <EditableAmount
                    key={extra.row}
                    versionId={version.id}
                    target={target}
                    label={extra.label}
                    row={extra.row}
                    kopecks={extra.kopecks}
                    correction={correctionOf(version, target)}
                    canEdit={editable}
                  />
                );
              })}
            </ul>
            <p className="mt-1 text-meta text-text-3">
              В итог не входят. Взять в стоимость можно в «Своё правило для объекта» или в правиле
              компании.
            </p>
          </section>
        ) : null}

        {view.labor ? (
          <p className="text-body">
            Трудозатраты рабочих по смете: <span className="tnum">{view.labor.value}</span>{" "}
            <span className="text-meta text-text-3">· строка {view.labor.row}</span>
          </p>
        ) : null}

        <section
          aria-labelledby="estimate-cost"
          className="rounded-card border border-line-2 p-card"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="estimate-cost" className="text-heading">
              Стоимость работ
            </h3>
            {ownRule ? <Chip tone="info">Своё правило</Chip> : null}
            <Chip tone={rule.status === "confirmed" ? "ok" : "decide"}>
              {RULE_STATUS_LABEL[rule.status]}
            </Chip>
          </div>
          <p className="mt-1 text-title tnum" data-testid="estimate-candidate">
            {view.cost ?? "Нет строк для правила"}
          </p>
          <p className="mt-1 text-meta text-text-2">
            {view.formula}
            {view.costRub !== null ? `. В записи идёт целыми рублями: ${fmtRub(view.costRub)}` : ""}
          </p>
          {!ready.ok && !confirmed && !canManage ? (
            <p className="mt-2 text-meta text-warn">{ready.reason}</p>
          ) : null}
          {canManageRules && version.objectId ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => onRule(version.objectId!)}>
                Своё правило для объекта
              </Button>
              {ownRule && rule.status !== "confirmed" ? (
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={async () => {
                    const result = await estimateActions.confirmRule({
                      objectId: version.objectId,
                      terms: rule.terms,
                    });
                    if (result.ok) notify("Правило объекта подтверждено и записано в журнал");
                    else toast.error(result.message);
                  }}
                >
                  Подтвердить правило объекта
                </Button>
              ) : null}
              {ownRule ? (
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={async () => {
                    const result = await estimateActions.resetObjectRule(version.objectId!);
                    if (result.ok)
                      notify(
                        `Объект снова по правилу компании. Пересчитано записей: ${result.value.changedEntries}`,
                      );
                    else toast.error(result.message);
                  }}
                >
                  Вернуть правило компании
                </Button>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      {canManage && removal.reason ? (
        <p className="mt-section text-meta text-text-3" data-testid="estimate-delete-blocked">
          {removal.reason}
        </p>
      ) : null}
      {canManage && removal.ok ? (
        <DeleteConfirm
          testId="estimate-delete-dialog"
          trigger={
            <Button
              variant="destructive"
              className="mt-section self-start"
              data-testid="estimate-delete"
            >
              <Trash2 aria-hidden />
              Удалить смету
            </Button>
          }
          title="Удалить смету?"
          description={
            <p>
              Разбор и загруженный файл удалятся. Тот же файл можно будет загрузить заново. Объекты
              и записи времени не меняются.
            </p>
          }
          confirmLabel="Удалить смету"
          onConfirm={async () => {
            const result = await cleanup.deleteEstimate(version.id);
            if (!result.ok) {
              toast.error(result.message);
              return false;
            }
            toast.success("Смета удалена");
            onClose();
            return true;
          }}
        />
      ) : null}

      <PickerSheet
        open={picker}
        onOpenChange={setPicker}
        title="Объект сметы"
        searchLabel="Адрес или номер"
        value={version.objectId}
        onPick={(id) => void link(id)}
        options={directory.objects.map((o) => ({ value: o.id, label: o.label, meta: o.code }))}
        {...(object ? {} : { createLabel: "Создать новый объект", onCreate: startCreate })}
      />
    </>
  );
  // Компьютер: деталь справа 420, как у записи и объекта; телефон: шторка
  return desktop ? (
    <SidePanel
      open
      onOpenChange={(next) => (next ? undefined : onClose())}
      eyebrow={`Версия ${version.version}. Итоги с номерами строк файла`}
      title={version.format ? ESTIMATE_FORMAT_LABEL[version.format] : "Разбор сметы"}
      actions={footer}
    >
      {content}
    </SidePanel>
  ) : (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      id="estimate-version"
      title={version.format ? ESTIMATE_FORMAT_LABEL[version.format] : "Разбор сметы"}
      description={`Версия ${version.version}. Итоги с номерами строк файла`}
      actions={footer}
    >
      {content}
    </Sheet>
  );
}
