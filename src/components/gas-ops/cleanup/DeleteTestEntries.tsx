import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGasCleanup, useTestEntries } from "@/api/gas-cleanup";
import { plural } from "@/lib/format";
import { toast } from "@/lib/toast";
import { DeleteConfirm } from "./DeleteConfirm";

/**
 * «Удалить тестовые» (ADR-100): записи с меткой «тест», которые менеджер или администратор
 * внёс для показа. Одна кнопка с подтверждением; настоящие записи не трогаются,
 * записи закрытой недели остаются
 */
export function DeleteTestEntries() {
  const { removable, locked, can } = useTestEntries();
  const cleanup = useGasCleanup();
  if (!can || removable + locked === 0) return null;
  const words = (n: number) =>
    `${n} ${plural(n, "тестовая запись", "тестовые записи", "тестовых записей")}`;
  return (
    <DeleteConfirm
      testId="delete-test-entries-dialog"
      trigger={
        <Button variant="outline" disabled={removable === 0} data-testid="delete-test-entries">
          <Trash2 aria-hidden />
          Удалить тестовые: {removable}
        </Button>
      }
      title="Удалить тестовые записи?"
      description={
        <>
          <p>
            Будет удалено: {words(removable)} вместе с решениями проверки. Вернуть их нельзя.
            Настоящие записи останутся.
          </p>
          {locked > 0 ? <p>В закрытой неделе останется: {words(locked)}.</p> : null}
        </>
      }
      confirmLabel="Удалить"
      onConfirm={async () => {
        const result = await cleanup.deleteTestEntries();
        if (!result.ok) {
          toast.error(result.message);
          return false;
        }
        toast.success(`Удалено: ${words(result.value.removed)}`);
        return true;
      }}
    />
  );
}
