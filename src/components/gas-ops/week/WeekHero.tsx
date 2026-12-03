/**
 * Сводка недели (ADR-076, переделка ADR-095). Суммы только из принятых записей.
 *
 * Одна карточка вместо двух: четыре показателя в строку (главный — начислено), полоса
 * «принято / ждут / уточнить» с переходом к следующему шагу, ниже дни столбиками с высотой
 * по сумме. Точечное табло убрано: на рабочем экране оно читалось как декор, а не как число
 * (чек-лист Dashboard: ключевые цифры читаются сразу, с периодом рядом).
 */
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { fmtManHours, fmtRub, type GasWeekView } from "@/api/gas-ops";
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";

const WEEKDAY = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
function weekday(iso: string): string {
  return WEEKDAY[new Date(`${iso}T12:00:00`).getDay()] ?? "";
}

export function WeekHero({ view, today }: { view: GasWeekView; today: string }) {
  const { metrics } = view;
  const [day, setDay] = useState<string | null>(null);
  const picked = view.byDay.find((d) => d.day === day);
  const waiting = metrics.pending + metrics.clarify;
  const total = metrics.confirmed + waiting;
  const peak = Math.max(1, ...view.byDay.map((d) => d.value ?? 0));
  const stats = [
    { label: "Часы", value: fmtManHours(metrics.minutes, "ч") },
    {
      label: "Выработка за час",
      value: metrics.outputPerHour === null ? "Нет часов" : `${fmtRub(metrics.outputPerHour)}/ч`,
    },
    { label: "Принято записей", value: total ? `${metrics.confirmed} из ${total}` : "0" },
  ];
  return (
    <section
      aria-label="Итог недели"
      data-testid="week-hero"
      className="surface-1 flex min-w-0 flex-col"
    >
      <div className="grid grid-cols-3 gap-x-4 gap-y-3 p-4 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] lg:gap-x-6 lg:p-5">
        <div className="col-span-3 min-w-0 lg:col-span-1">
          <p className="text-meta text-text-2">Начислено за неделю · только принятые</p>
          <p className="mt-1 type-kpi tnum" data-testid="week-hero-sum">
            {fmtRub(metrics.accruedRub)}
          </p>
        </div>
        <dl className="contents">
          {stats.map((stat) => (
            <div key={stat.label} className="min-w-0 lg:border-l lg:border-line lg:pl-5">
              <dt className="text-meta text-text-2">{stat.label}</dt>
              <dd className="mt-1 text-body-strong tnum lg:text-title">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="flex flex-col gap-2 border-t border-line px-4 py-3 lg:px-5">
        <div
          className="ready-track"
          role="img"
          aria-label={`Принято ${metrics.confirmed}, ждут ${metrics.pending}, на уточнении ${metrics.clarify}`}
        >
          {metrics.confirmed ? (
            <span className="bg-up" style={{ flexGrow: metrics.confirmed }} />
          ) : null}
          {metrics.pending ? (
            <span className="bg-flame" style={{ flexGrow: metrics.pending }} />
          ) : null}
          {metrics.clarify ? (
            <span className="bg-panel-3" style={{ flexGrow: metrics.clarify }} />
          ) : null}
          {total === 0 ? <span className="bg-panel-2" style={{ flexGrow: 1 }} /> : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-text-2">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-up" />
              {metrics.confirmed} принято
            </span>
            {metrics.pending ? (
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full bg-flame" />
                {metrics.pending} ждут проверки
              </span>
            ) : null}
            {metrics.clarify ? (
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-2 rounded-full bg-panel-3" />
                {metrics.clarify} на уточнении
              </span>
            ) : null}
            {waiting === 0 ? <span className="text-ok">Все записи недели проверены</span> : null}
          </p>
          <span className="flex flex-wrap items-center gap-2">
            {waiting ? (
              <Link to="/gas/moderation" className="mono-btn mono-btn-secondary focus-ring">
                {waiting} {plural(waiting, "запись ждёт", "записи ждут", "записей ждут")} решения
              </Link>
            ) : null}
            <Link to="/gas/tabel" className="mono-btn mono-btn-quiet focus-ring">
              Табель и Excel →
            </Link>
          </span>
        </div>
      </div>

      {view.byDay.length ? (
        <div className="border-t border-line px-4 py-3 lg:px-5">
          <div
            role="group"
            aria-label="Начислено по дням"
            className="grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(7rem,1fr))]"
          >
            {view.byDay.map((d) => {
              const share = d.value === null ? 0 : d.value / peak;
              return (
                <button
                  key={d.day}
                  type="button"
                  aria-pressed={day === d.day}
                  aria-label={`${weekday(d.day)}: ${d.value === null ? "записей нет" : fmtRub(d.value)}`}
                  onClick={() => setDay(day === d.day ? null : d.day)}
                  className={cn(
                    "flex min-h-12 flex-col gap-1.5 rounded-control px-2.5 py-2 text-left focus-ring",
                    day === d.day ? "bg-orange-dim ring-1 ring-orange" : "hover:bg-panel-2",
                  )}
                >
                  <span className="flex items-baseline justify-between gap-1 text-meta text-text-2">
                    <span>
                      {weekday(d.day)} {d.day.slice(8, 10)}.{d.day.slice(5, 7)}
                    </span>
                    {d.day === today ? <span className="text-text-3">сегодня</span> : null}
                  </span>
                  <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-panel-2">
                    <span
                      className="block h-full rounded-full bg-up"
                      style={{ width: `${Math.round(share * 100)}%` }}
                    />
                  </span>
                  <span className="truncate text-meta-strong tnum">
                    {d.value === null ? "Нет записей" : fmtRub(d.value)}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-meta text-text-3 max-sm:sr-only" aria-live="polite">
            {picked
              ? `${weekday(picked.day)}: ${picked.value === null ? "записей нет" : fmtRub(picked.value)}`
              : "Факт по принятым записям. Нажмите день, чтобы сверить сумму."}
          </p>
        </div>
      ) : null}
    </section>
  );
}
