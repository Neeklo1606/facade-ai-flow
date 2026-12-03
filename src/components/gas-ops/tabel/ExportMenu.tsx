/**
 * Выгрузка недели (ADR-066): одно меню на компьютере и телефоне. У каждого файла сказано,
 * что в него войдёт: «109 принятых записей» или «115 записей, из них 6 непроверенных».
 * Утверждённый файл недоступен, пока не пройдена итоговая проверка (ADR-053, 5), и меню
 * говорит это рядом с пунктом, а не после нажатия.
 */
import { Link } from "@tanstack/react-router";
import { CloudOff, Download, FileCheck2, FilePen, FileText, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { plural } from "@/lib/format";

/** PDF печатью браузера (ADR-072): лист A4, только принятые записи */
const PDF_HINT = "Показатели и табель на листе A4, только принятые";

export function ExportMenu({
  confirmed,
  unchecked,
  finalLeft,
  busy,
  onDownload,
  sheetStatus,
  sheetConnected,
  onSync,
  wide,
  icon = false,
  tour = true,
}: {
  /** Принятые записи недели: они идут в утверждённый файл */
  confirmed: number;
  /** Ждут проверки или уточнения: попадут только в черновик */
  unchecked: number;
  /** Сколько записей ещё ждут итоговой проверки на «Неделе» */
  finalLeft: number;
  busy: boolean;
  onDownload: (kind: "approved" | "draft") => void;
  sheetStatus: string;
  sheetConnected: boolean;
  onSync: () => void;
  /**
   * Телефон: утверждённый файл одним касанием, под кнопкой состав файла и «Черновик».
   * Меню на телефоне — лишнее касание перед самым частым действием
   */
  wide?: boolean;
  /** Телефон, режим таблицы: меню за кнопкой-значком, панель остаётся одной строкой */
  icon?: boolean;
  /** Цель тура `data-tour="export"`: одна на экран */
  tour?: boolean;
}) {
  const records = (n: number) => `${n} ${plural(n, "запись", "записи", "записей")}`;
  // Нет принятых — утверждённый файл был бы пустым (ADR-097): кнопка объясняет, что сделать
  const nothing = confirmed === 0;
  const approvedHint =
    finalLeft > 0
      ? `Сначала итоговая проверка: осталось ${finalLeft}`
      : nothing
        ? unchecked
          ? `Принятых записей нет: примите ${unchecked} в «Проверке»`
          : "Принятых записей за неделю нет"
        : `${records(confirmed)}, только принятые`;
  const draftHint = unchecked
    ? `${records(confirmed + unchecked)}, из них ${unchecked} ${plural(unchecked, "непроверенная", "непроверенные", "непроверенных")}`
    : `${records(confirmed)}, непроверенных нет`;

  if (wide) {
    return (
      <div className="flex flex-col gap-2" data-testid="export-phone">
        <Button
          data-tour={tour ? "export" : undefined}
          disabled={busy || finalLeft > 0 || nothing}
          className="h-12 w-full"
          onClick={() => onDownload("approved")}
        >
          <Download aria-hidden />
          Выгрузить Excel
        </Button>
        <p className="type-small text-ink-3">{approvedHint}</p>
        <Button
          variant="outline"
          disabled={busy}
          className="w-full"
          onClick={() => onDownload("draft")}
        >
          <FilePen aria-hidden />
          Черновик Excel
        </Button>
        <p className="type-small text-ink-3">Черновик: {draftHint}</p>
        <Button variant="outline" asChild className="w-full">
          <Link to="/gas/print" search={{ auto: true }}>
            <FileText aria-hidden />
            PDF для руководителя
          </Link>
        </Button>
        <p className="type-small text-ink-3">{PDF_HINT}</p>
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {icon ? (
          <Button
            variant="outline"
            size="icon"
            className="size-11 shrink-0"
            aria-label="Выгрузить"
            title="Выгрузить"
            data-tour={tour ? "export" : undefined}
            disabled={busy}
          >
            <Download aria-hidden />
          </Button>
        ) : (
          <Button data-tour={tour ? "export" : undefined} disabled={busy}>
            <Download aria-hidden />
            Выгрузить
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="filter-pop w-80 border-0 p-1.5">
        <DropdownMenuItem
          className="export-item"
          disabled={busy || finalLeft > 0 || nothing}
          onSelect={() => onDownload("approved")}
        >
          <FileCheck2 aria-hidden className="mt-0.5 size-5 shrink-0 text-up" />
          <span className="flex min-w-0 flex-col">
            <span className="text-body-strong">Excel утверждённый</span>
            <span className="type-small text-ink-3">{approvedHint}</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="export-item"
          disabled={busy}
          onSelect={() => onDownload("draft")}
        >
          <FilePen aria-hidden className="mt-0.5 size-5 shrink-0 text-flame-text" />
          <span className="flex min-w-0 flex-col">
            <span className="text-body-strong">Excel черновик</span>
            <span className="type-small text-ink-3">{draftHint}</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="export-item">
          <Link to="/gas/print" search={{ auto: true }}>
            <FileText aria-hidden className="mt-0.5 size-5 shrink-0 text-ink-3" />
            <span className="flex min-w-0 flex-col">
              <span className="text-body-strong">PDF для руководителя</span>
              <span className="type-small text-ink-3">{PDF_HINT}</span>
            </span>
          </Link>
        </DropdownMenuItem>
        {finalLeft > 0 ? (
          <DropdownMenuItem asChild className="export-item">
            <Link to="/gas/week" className="type-label text-flame-text">
              Перейти к итоговой проверке
            </Link>
          </DropdownMenuItem>
        ) : nothing && unchecked ? (
          <DropdownMenuItem asChild className="export-item">
            <Link to="/gas/moderation" className="type-label text-flame-text">
              Перейти к проверке
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuLabel
          className="flex items-center gap-2 px-3 py-2 type-small font-normal text-ink-3"
          data-testid="sheet-status"
        >
          {sheetConnected ? null : <CloudOff aria-hidden className="size-4 shrink-0" />}
          {sheetStatus}
        </DropdownMenuLabel>
        {sheetConnected ? (
          <DropdownMenuItem className="export-item" onSelect={onSync}>
            <RefreshCw aria-hidden className="mt-0.5 size-5 shrink-0" />
            Обновить таблицу
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
