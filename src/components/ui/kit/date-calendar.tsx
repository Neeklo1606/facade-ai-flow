/**
 * Календарь поля даты (ADR-095). Отдельный кусок «по требованию»: react-day-picker и русская
 * локаль грузятся только при первом открытии календаря, свой порог в bundle-budget.json
 */
import { ru } from "react-day-picker/locale";
import { Calendar } from "@/components/ui/calendar";
import type { ComponentProps } from "react";

export default function DateCalendar(
  props: Omit<ComponentProps<typeof Calendar>, "locale" | "weekStartsOn" | "mode"> & {
    selected: Date | undefined;
    onSelect: (date: Date | undefined) => void;
  },
) {
  return <Calendar mode="single" locale={ru} weekStartsOn={1} className="date-cal" {...props} />;
}
