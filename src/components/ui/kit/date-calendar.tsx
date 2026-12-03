/**
 * Календарь полей даты и периода (ADR-095, ADR-098). Отдельный кусок «по требованию»:
 * react-day-picker и русская локаль грузятся только при первом открытии календаря.
 * Месяц и год выбираются списком (обратная связь 03.12: листать стрелками до нужного года
 * неудобно), неделя с понедельника, ячейки компактные.
 */
import { ru } from "react-day-picker/locale";
import { Calendar } from "@/components/ui/calendar";
import type { ComponentProps } from "react";

/* Тип целиком, без Omit: Omit по объединению режимов (single / range) теряет связь mode и selected */
export type DateCalendarProps = ComponentProps<typeof Calendar>;

const START = new Date(2024, 0, 1);
const END = new Date(2030, 11, 31);

export default function DateCalendar(props: DateCalendarProps) {
  return (
    <Calendar
      locale={ru}
      weekStartsOn={1}
      captionLayout="dropdown"
      startMonth={START}
      endMonth={END}
      className="date-cal"
      // Список месяцев по-русски: базовый календарь берёт язык браузера («Dec»)
      formatters={{
        formatMonthDropdown: (date) => {
          const name = date.toLocaleString("ru-RU", { month: "long" });
          return name.charAt(0).toUpperCase() + name.slice(1);
        },
      }}
      {...props}
    />
  );
}
