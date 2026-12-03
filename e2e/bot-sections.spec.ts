import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, open, test } from "./fixtures";
import { gasRole } from "./gas-helpers";

/*
 * Обратная связь 03.12, путь тестировщика целиком: смета загружена, объект привязан, бригаде
 * назначены два раздела. Табель до первой записи говорит «Ждём время» по этому объекту, бот
 * бригадира спрашивает раздел кнопками и отправляет запись, после чего объект — строка табеля.
 */

const file = () => {
  const path = join(tmpdir(), `gaika-bot-sections-${process.pid}.xlsx`);
  execFileSync("bun", ["run", "e2e/gas-estimate-file.cli.ts", path]);
  return path;
};

test("два раздела у бригады: табель ждёт время, бот спрашивает раздел, запись в табеле", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // Новый объект, как у тестировщика: записей по нему ещё нет
  await open(page, "/gas/demo");
  await page.getByRole("button", { name: "Добавить объект", exact: true }).click();
  const add = page.getByRole("dialog");
  await add.getByLabel("Адрес", { exact: true }).fill("ул. Раздольная, 5");
  await add.getByLabel("Номер объекта", { exact: true }).fill("РАЗД-5");
  await add.getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(add).toHaveCount(0);

  await open(page, "/gas/estimates");
  await page.getByRole("button", { name: "Импорт по колонкам", exact: true }).click();
  await page.getByTestId("estimate-file").setInputFiles(file());
  await page.getByRole("button", { name: "Всё верно, применить", exact: true }).click();
  const parsed = page.getByTestId("estimate-parsed");
  await parsed.getByRole("button", { name: "Выбрать объект", exact: true }).click();
  await page
    .getByRole("dialog")
    .last()
    .getByRole("button")
    .filter({ hasText: "РАЗД-5" })
    .first()
    .click();

  await open(page, "/gas/demo");
  const selector = page.getByRole("combobox", { name: "Объект для демонстрации", exact: true });
  const id = await selector
    .locator("option")
    .filter({ hasText: "РАЗД-5" })
    .first()
    .getAttribute("value");
  await selector.selectOption(id!);
  const rows = page.getByTestId("object-sections").getByTestId("section-row");
  expect(await rows.count()).toBeGreaterThanOrEqual(2);
  for (const i of [0, 1]) {
    await rows.nth(i).getByRole("button", { name: "Назначить бригаду", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: "Бригада", exact: true }).selectOption("brg-1");
    await dialog.getByRole("button", { name: "Назначить", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  const titles = [
    (await rows.nth(0).locator("p").first().innerText()).trim(),
    (await rows.nth(1).locator("p").first().innerText()).trim(),
  ];

  // Табель: объект с назначенными разделами назван в «Ждём время», список раскрыт сразу
  await open(page, "/gas/tabel");
  const awaiting = page.getByTestId("tabel-awaiting");
  await expect(awaiting).toBeVisible();
  const row = awaiting.getByTestId("tabel-awaiting-row").filter({ hasText: "Бригада 1" }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText(titles[0]!.slice(0, 12));

  // «Внести время» прямо из табеля (ADR-097): форма бригадира на этой бригаде и объекте
  const objectLabel = (await row.locator("p").first().innerText()).trim();
  await row.getByRole("link", { name: "Внести время" }).click();
  await expect(page).toHaveURL(/\/gas\/brigade\?.*brigade=brg-1/);
  await expect(page.getByRole("heading", { name: "Добавить время" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Объект" })).toContainText(objectLabel);

  // Бот бригадира: объект среди кнопок дня, после дня вопрос о разделе
  await gasRole(page, "Бригадир");
  await open(page, "/gas/foreman");
  const bot = page.locator('[data-tour="bot"]');
  const current = bot.locator("[data-stage]");
  await current.getByRole("button", { name: "Внести время" }).click();
  await current.getByRole("button").filter({ hasText: "РАЗД-5" }).first().click();
  await current.getByRole("button", { name: /^Сегодня/ }).click();
  await expect(current).toContainText("Какой раздел сметы делали?");
  await current.getByRole("button", { name: titles[1]!, exact: true }).click();
  await current.getByRole("button", { name: "08:00–16:00", exact: true }).click();
  await current.getByRole("button", { name: /^30 мин/ }).click();
  await expect(current).toContainText(`Раздел${titles[1]}`);
  await current.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(current).toContainText(/Отправлено\. Запись ГЗ-\d{5}/);
});
