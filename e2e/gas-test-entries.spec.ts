import { expect, open, test } from "./fixtures";

/**
 * Тестовые записи для показа (ADR-100): менеджер вносит время без бота с галочкой
 * «Тестовая запись», запись видна меткой «тест» в «Журнале» и удаляется одной кнопкой
 */

test.use({ viewport: { width: 1440, height: 900 } });

test("тестовая запись: внести с меткой, увидеть в журнале, удалить одной кнопкой", async ({
  page,
}) => {
  // Менеджер (роль демо по умолчанию) открывает форму бригадира на бригаде и объекте
  await open(page, "/gas/brigade?brigade=brg-1&object=obj-m1");
  await expect(page.getByRole("heading", { name: "Добавить время" })).toBeVisible();
  await page.getByRole("textbox", { name: "Время работы" }).fill("5-8");
  await page.getByRole("button", { name: "Проверить" }).click();
  await expect(page.getByText("Проверьте перед отправкой")).toBeVisible();
  await page.getByRole("checkbox", { name: /Тестовая запись для показа/ }).check();
  await page.getByRole("button", { name: "Отправить" }).click();
  await expect(page.getByText(/ГЗ-\d{5}/).first()).toBeVisible();

  // «Журнал»: метка «тест» у записи и кнопка удаления с числом
  await open(page, "/gas/entries");
  await expect(page.locator("[data-test-mark]")).toHaveCount(1);
  const remove = page.getByTestId("delete-test-entries");
  await expect(remove).toHaveText(/Удалить тестовые: 1/);
  await remove.click();
  const dialog = page.getByTestId("delete-test-entries-dialog");
  await expect(dialog).toContainText("1 тестовая запись");
  await dialog.getByRole("button", { name: "Удалить" }).click();
  await expect(page.locator("[data-sonner-toast]", { hasText: "Удалено" })).toBeVisible();
  await expect(page.locator("[data-test-mark]")).toHaveCount(0);
  await expect(remove).toHaveCount(0);
});
