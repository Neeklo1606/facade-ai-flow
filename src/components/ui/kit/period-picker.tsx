/**
 * Выбор периода (ADR-098): один на журнал, «Проверку» и отчёты вместо шторки с месяцем,
 * полосы недели и пары полей «с / по».
 *
 * Чек-лист Date Picker: быстрые варианты слева («Сегодня», «Эта неделя», «Прошлая неделя»,
 * «Этот месяц», «Все даты»), справа календарь диапазоном с выбором месяца и года списком,
 * неделя с понедельника. Окно компактное и раскрывается вверх, если внизу нет места.
 * Значения наружу ISO «гггг-мм-дд», пустая строка — граница не задана.
 */
import { CalendarDays, ChevronDown, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { toDate, toIso } from "./date-input";

const DateCalendar = lazy(() => import("./date-calendar"));

export interface Period {
  from: string;
  to: string;
}

/** Понедельник недели дня */
function monday(iso: string): string {
  const d = toDate(iso)!;
  const shift = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - shift);
  return toIso(d);
}

function addDays(iso: string, days: number): string {
  const d = toDate(iso)!;
  d.setDate(d.getDate() + days);
  return toIso(d);
}

/** Быстрые варианты от «сегодня» данных, не от часов браузера: в демо неделя своя */
export function periodPresets(today: string): { key: string; label: string; period: Period }[] {
  const week = monday(today);
  const month = `${today.slice(0, 8)}01`;
  const monthEnd = toIso(new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0));
  return [
    { key: "today", label: "Сегодня", period: { from: today, to: today } },
    { key: "week", label: "Эта неделя", period: { from: week, to: addDays(week, 6) } },
    {
      key: "last-week",
      label: "Прошлая неделя",
      period: { from: addDays(week, -7), to: addDays(week, -1) },
    },
    { key: "month", label: "Этот месяц", period: { from: month, to: monthEnd } },
    { key: "all", label: "Все даты", period: { from: "", to: "" } },
  ];
}

const short = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

/** Подпись кнопки: название варианта или «28.09–03.10» */
export function periodText(value: Period, today: string): string {
  const preset = periodPresets(today).find(
    (p) => p.period.from === value.from && p.period.to === value.to,
  );
  if (preset) return preset.label;
  if (value.from && value.to)
    return value.from === value.to ? short(value.from) : `${short(value.from)}–${short(value.to)}`;
  if (value.from) return `с ${short(value.from)}`;
  if (value.to) return `по ${short(value.to)}`;
  return "Все даты";
}

export function PeriodPicker({
  value,
  onChange,
  today,
  label = "Период",
  className,
}: {
  value: Period;
  onChange: (value: Period) => void;
  /** «Сегодня» данных: от него считаются быстрые варианты */
  today: string;
  /** Доступное имя кнопки: «Период журнала» */
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const active = value.from !== "" || value.to !== "";
  const text = periodText(value, today);
  const presets = periodPresets(today);
  const pick = (period: Period) => {
    onChange(period);
    setOpen(false);
  };

  return (
    <span className="inline-flex shrink-0 items-center">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${label}: ${text}`}
            data-active={active || undefined}
            className={cn("filter-chip focus-ring", className)}
          >
            <CalendarDays aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0 truncate tnum">{text}</span>
            <ChevronDown aria-hidden className="filter-chip-caret size-4 shrink-0" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="flex w-auto max-w-[calc(100vw-24px)] flex-col gap-2 rounded-inset p-2 shadow-floating sm:flex-row"
        >
          <ul
            aria-label="Быстрый выбор периода"
            className="flex shrink-0 gap-1 overflow-x-auto sm:w-40 sm:flex-col"
          >
            {presets.map((p) => {
              const on = p.period.from === value.from && p.period.to === value.to;
              return (
                <li key={p.key} className="shrink-0">
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => pick(p.period)}
                    className={cn(
                      "flex min-h-control-sm w-full items-center rounded-control px-3 text-left text-meta focus-ring",
                      on ? "bg-inverse text-on-inverse" : "hover:bg-panel-2",
                    )}
                  >
                    {p.label}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="min-w-0 border-line sm:border-l sm:pl-2">
            <Suspense fallback={<div className="h-72 w-64" aria-busy="true" />}>
              <DateCalendar
                mode="range"
                selected={
                  value.from ? { from: toDate(value.from), to: toDate(value.to) } : undefined
                }
                defaultMonth={toDate(value.from) ?? toDate(today) ?? new Date()}
                onSelect={(range) =>
                  onChange({
                    from: range?.from ? toIso(range.from) : "",
                    to: range?.to ? toIso(range.to) : range?.from ? toIso(range.from) : "",
                  })
                }
              />
            </Suspense>
            <div className="flex items-center justify-between gap-2 border-t border-line px-1 pt-2">
              <span className="text-meta text-text-3 tnum">
                {value.from
                  ? `${short(value.from)} – ${short(value.to || value.from)}`
                  : "Все даты"}
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="mono-btn mono-btn-secondary h-control-sm px-3 text-meta focus-ring"
              >
                Готово
              </button>
            </div>
          </div>
        </PopoverContent>
      </Popover>
      {active ? (
        <button
          type="button"
          aria-label={`Сбросить: ${label}`}
          onClick={() => onChange({ from: "", to: "" })}
          className="filter-chip-clear focus-ring"
        >
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
    </span>
  );
}
