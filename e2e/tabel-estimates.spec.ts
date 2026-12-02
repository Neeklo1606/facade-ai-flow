import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, expectA11y, open, test } from "./fixtures";

/**
 * «Сметы» в табеле (обратная связь 02.12): смета объекта недели подтверждается прямо из
 * табеля, суммы приходят в табель; из разбора сметы «Показать в табеле» ведёт обратно.
 */
function grandXlsx(): string {
  const path = join(tmpdir(), `tabel-estimate-${process.pid}.xlsx`);
  execFileSync("bun", ["run", "e2e/gas-estimate-file.cli.ts", path]);
  return path;
}

test.describe("сметы в табеле", () => {
  test("смета ОБ-002: подтвердить из табеля, открыть и вернуться в табель", async ({ page }) => {
    // Смета ждёт подтверждения у ОБ-002
    await open(page, "/gas/estimates");
    await page.getByRole("button", { name: "Импорт по колонкам" }).click();
    await page.getByTestId("estimate-file").setInputFiles(grandXlsx());
    await page.getByRole("button", { name: "Всё верно, применить" }).click();
    const parsed = page.getByTestId("estimate-parsed");
    await expect(parsed).toBeVisible({ timeout: 15_000 });
    await parsed.getByRole("button", { name: "Выбрать объект" }).click();
    await page
      .getByRole("dialog")
      .last()
      .getByRole("button")
      .filter({ hasText: "ОБ-002" })
      .first()
      .click();
    await expect(parsed.getByTestId("estimate-to-tabel")).toBeVisible();

    // Табель: панель смет, строка ОБ-002 ждёт подтверждения
    await open(page, "/gas/tabel");
    await page.getByTestId("tabel-estimates-open").click();
    const panel = page.getByTestId("tabel-estimates");
    await expect(panel).toBeVisible();
    const row = panel.getByTestId("tabel-estimate-row").filter({ hasText: "ОБ-002" });
    await expect(row.getByText("Ждёт подтверждения")).toBeVisible();
    await expectA11y(page, "сметы в табеле");
    await row.getByTestId("tabel-estimate-confirm").click();
    await expect(page.getByText(/Смета ОБ-002 подтверждена: 100\s000\s₽/)).toBeVisible();

    // После подтверждения строка уходит из «Нужно действие», во «Все» — подтверждена
    await panel.getByRole("tab", { name: "Все" }).click();
    const done = panel.getByTestId("tabel-estimate-row").filter({ hasText: "ОБ-002" });
    await expect(done.getByText(/Подтверждена, версия/)).toBeVisible();

    // Открыть смету и вернуться в табель объекта
    await done.getByTestId("tabel-estimate-open").click();
    await expect(page).toHaveURL(/\/gas\/estimates\?open=/);
    await page.getByTestId("estimate-to-tabel").click();
    await expect(page).toHaveURL(/\/gas\/tabel\?q=/);
    await expect(page.getByRole("toolbar", { name: "Панель табеля" })).toBeVisible();
  });
});
