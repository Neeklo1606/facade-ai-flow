/**
 * Метка тестовой записи для показа (ADR-100): рядом с номером или заголовком записи,
 * чтобы тестовые часы не приняли за настоящие. Удаляются одной кнопкой в «Журнале»
 */
import { cn } from "@/lib/utils";

export function TestMark({
  on,
  className,
}: {
  on: boolean | null | undefined;
  className?: string;
}) {
  if (!on) return null;
  return (
    <span
      title="Тестовая запись для показа"
      data-test-mark
      className={cn(
        "inline-flex shrink-0 items-center rounded-full bg-warn-bg px-2 text-meta-strong text-text",
        className,
      )}
    >
      тест
    </span>
  );
}
