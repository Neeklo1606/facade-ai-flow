/**
 * Поле даты «Газа» (ADR-095): одно на все экраны вместо стандартного поля браузера,
 * которое в каждом браузере выглядит по-своему.
 *
 * Чек-лист Date Picker: дату можно напечатать («03.10.2026», «3.10.26» или «2026-10-03») или
 * выбрать в календаре; неделя с понедельника, русские месяцы, кнопка «Сегодня», даты вне
 * min/max недоступны. Значение наружу всегда ISO «гггг-мм-дд» или пустая строка.
 */
import { CalendarDays, X } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type InputHTMLAttributes } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** «2026-10-03» → «03.10.2026» */
export function isoToRu(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

/** Напечатанная дата в ISO или null, если даты нет: «3.10.26», «03.10.2026», «2026-10-03» */
export function parseRuDate(text: string): string | null {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  const ruDate = /^(\d{1,2})[.\-/ ](\d{1,2})[.\-/ ](\d{2}|\d{4})$/.exec(t);
  let y: number, m: number, d: number;
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (ruDate) {
    [d, m, y] = [Number(ruDate[1]), Number(ruDate[2]), Number(ruDate[3])];
    if (y < 100) y += 2000;
  } else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const DateCalendar = lazy(() => import("./date-calendar"));

export function toDate(iso: string): Date | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : undefined;
}

export function toIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

type NativeProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "type" | "min" | "max" | "defaultValue"
>;

export function DateInput({
  value,
  onChange,
  min,
  max,
  className,
  inputClassName,
  clearable = false,
  ...rest
}: NativeProps & {
  /** ISO «гггг-мм-дд» или пустая строка */
  value: string;
  onChange: (iso: string) => void;
  min?: string | undefined;
  max?: string | undefined;
  /** Класс обёртки */
  className?: string;
  /** Класс самого поля: высота и рамка как у соседних полей формы */
  inputClassName?: string;
  /** Крестик «Очистить» в поле */
  clearable?: boolean;
}) {
  const [text, setText] = useState(isoToRu(value));
  const [open, setOpen] = useState(false);
  // Значение сменили снаружи («Неделя отчёта», сброс): поле показывает его
  useEffect(() => {
    if (parseRuDate(text) !== value) setText(isoToRu(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const inRange = (iso: string) => (!min || iso >= min) && (!max || iso <= max);
  const invalid =
    text.trim() !== "" && (parseRuDate(text) === null || !inRange(parseRuDate(text)!));

  const type = (next: string) => {
    setText(next);
    if (next.trim() === "") return onChange("");
    const iso = parseRuDate(next);
    if (iso && inRange(iso)) onChange(iso);
  };

  const pick = (iso: string) => {
    setText(isoToRu(iso));
    onChange(iso);
    setOpen(false);
  };

  const today = toIso(new Date());
  return (
    <div className={cn("date-input relative flex min-w-0 items-center", className)}>
      <input
        {...rest}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={rest.placeholder ?? "дд.мм.гггг"}
        aria-invalid={invalid || undefined}
        value={text}
        onChange={(event) => type(event.target.value)}
        onBlur={(event) => {
          // Уходя из поля, показываем дату в одном виде: «3.10.26» → «03.10.2026»
          const iso = parseRuDate(text);
          if (iso && inRange(iso)) setText(isoToRu(iso));
          rest.onBlur?.(event);
        }}
        className={cn(
          "mono-input w-full min-w-0 pe-20 tnum focus-ring",
          invalid && "border-down",
          inputClassName,
        )}
      />
      <span className="absolute inset-y-0 end-1 flex items-center gap-0.5">
        {clearable && text ? (
          <button
            type="button"
            aria-label="Очистить дату"
            onClick={() => type("")}
            className="grid size-9 place-items-center rounded-full text-ink-3 hover:bg-panel-2 hover:text-ink focus-ring"
          >
            <X aria-hidden className="size-4" />
          </button>
        ) : null}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Открыть календарь"
              className="grid size-9 place-items-center rounded-full text-ink-2 hover:bg-panel-2 hover:text-ink focus-ring"
            >
              <CalendarDays aria-hidden className="size-[18px]" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={6}
            className="w-auto rounded-inset p-2 shadow-floating"
          >
            <Suspense fallback={<div className="h-72 w-64" aria-busy="true" />}>
              <DateCalendar
                mode="single"
                selected={toDate(value)}
                defaultMonth={toDate(value) ?? toDate(max ?? "") ?? new Date()}
                onSelect={(date) => (date ? pick(toIso(date)) : undefined)}
                disabled={[
                  ...(min ? [{ before: toDate(min)! }] : []),
                  ...(max ? [{ after: toDate(max)! }] : []),
                ]}
              />
            </Suspense>
            <div className="flex items-center justify-between gap-2 border-t border-line px-2 pt-2">
              <button
                type="button"
                disabled={!inRange(today)}
                onClick={() => pick(today)}
                className="mono-btn mono-btn-quiet h-control-sm px-3 text-meta focus-ring"
              >
                Сегодня
              </button>
              {value ? (
                <button
                  type="button"
                  onClick={() => {
                    type("");
                    setOpen(false);
                  }}
                  className="mono-btn mono-btn-quiet h-control-sm px-3 text-meta focus-ring"
                >
                  Очистить
                </button>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
      </span>
    </div>
  );
}
