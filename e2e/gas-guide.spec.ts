import type { Page } from "@playwright/test";
import { expect, open, test } from "./fixtures";

/**
 * Инструкция по ролям и маршрут показа (ADR-096): вкладки ролей со снимками, «Инструкция»
 * в меню каждой роли, «Назад» и «Вперёд» браузера на маршруте показа возвращают вкладку,
 * фильтры и открытую запись.
 */

const selectedTab = (page: Page) =>
  page.getByRole("tablist", { name: "Роли инструкции" }).getByRole("tab", { selected: true });

test.describe("инструкция, 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("вкладки всех ролей, у шага три строки, снимок и «Открыть этот экран»", async ({ page }) => {
    await open(page, "/gas/guide");
    const tabs = page.getByRole("tablist", { name: "Роли инструкции" }).getByRole("tab");
    await expect(tabs).toHaveText([
      "Показ клиенту",
      "Бригадир",
      "Менеджер",
      "Руководитель",
      "Администратор",
      "Прораб",
      "Снабженец",
      "ПТО",
      "Как считается",
    ]);
    // Без вкладки в адресе открыта своя роль: в демо по умолчанию менеджер
    await expect(selectedTab(page)).toHaveText("Менеджер");

    await tabs.filter({ hasText: "Показ клиенту" }).click();
    const panel = page.locator("#guide-panel-show");
    await expect(panel.locator("li")).toHaveCount(7);
    await expect(panel.getByText("Как вернуться к записи", { exact: true })).toHaveCount(7);
    await expect(panel.getByTestId("guide-show")).toHaveCount(7);
    // Снимки загрузились: у картинки есть размер
    const images = panel.locator("img");
    await expect(images).toHaveCount(7);
    for (const image of await images.all()) {
      await image.scrollIntoViewIfNeeded();
      await expect
        .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
    }
  });

  test("вкладка в адресе: «Назад» возвращает прежнюю вкладку", async ({ page }) => {
    await open(page, "/gas/guide");
    const tab = (name: string) =>
      page.getByRole("tablist", { name: "Роли инструкции" }).getByRole("tab", { name });
    await tab("Бригадир").click();
    await expect(page).toHaveURL(/tab=foreman/);
    await tab("ПТО").click();
    await expect(page).toHaveURL(/tab=pto/);
    await page.goBack();
    await expect(selectedTab(page)).toHaveText("Бригадир");
    await page.goForward();
    await expect(selectedTab(page)).toHaveText("ПТО");
  });

  test("шаг снабжения открывает экран роли со сменой роли", async ({ page }) => {
    await open(page, "/gas/guide?tab=supply");
    await page.locator("#guide-panel-supply [data-testid='guide-show']").first().click();
    await expect(page).toHaveURL(/\/gas\/supply/);
    await expect(page.getByRole("button", { name: /^Вы: / }).first()).toHaveAccessibleName(
      /Снабженец/,
    );
  });

  test("«Инструкция» в левом меню менеджера и в профиле", async ({ page }) => {
    await open(page, "/gas/moderation");
    const side = page.getByRole("navigation", { name: "Разделы", exact: true });
    await side.getByRole("link", { name: "Инструкция" }).click();
    await expect(page).toHaveURL(/\/gas\/guide$/);
    await expect(selectedTab(page)).toHaveText("Менеджер");
    await page.getByRole("button", { name: /^Вы: / }).first().click();
    await expect(page.getByRole("link", { name: "Инструкция" }).last()).toBeVisible();
  });
});

test.describe("инструкция, 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("бригадир находит «Инструкцию» в профиле", async ({ page }) => {
    await open(page, "/gas");
    await page.getByTestId("gas-role-foreman").click();
    await expect(page).toHaveURL(/\/gas\/brigade$/);
    await page.getByRole("button", { name: /^Вы: / }).filter({ visible: true }).first().click();
    await page.getByRole("link", { name: "Инструкция" }).click();
    await expect(page).toHaveURL(/\/gas\/guide$/);
    await expect(selectedTab(page)).toHaveText("Бригадир");
  });
});

test.describe("маршрут показа: «Назад» и «Вперёд» браузера, 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("проверка: вкладка, фильтр, поиск и открытая запись в адресе", async ({ page }) => {
    await open(page, "/gas/moderation");
    const pills = page.getByRole("tablist", { name: "Статус записи" });
    await pills.getByRole("tab", { name: /^Принятые/ }).click();
    await expect(page).toHaveURL(/tab=confirmed/);
    await pills.getByRole("tab", { name: /^Новые/ }).click();
    await expect(page).not.toHaveURL(/tab=/);

    // Открытая запись: шаг истории, «Назад» закрывает, «Вперёд» открывает снова
    const card = page.locator("[data-queue-card]").first();
    await card.click();
    await expect(page).toHaveURL(/open=/);
    await expect(page.locator('[data-tour="review-confirm"]:visible')).toHaveCount(1);
    await page.goBack();
    await expect(page).not.toHaveURL(/open=/);
    await expect(page.locator('[data-tour="review-confirm"]:visible')).toHaveCount(0);
    await page.goForward();
    await expect(page.locator('[data-tour="review-confirm"]:visible')).toHaveCount(1);

    // Ещё «Назад»: запись закрыта на «Новых», затем вкладка «Принятые» по истории
    await page.goBack();
    await expect(pills.getByRole("tab", { name: /^Новые/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.goBack();
    await expect(pills.getByRole("tab", { name: /^Принятые/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Поиск переживает уход с экрана и «Назад»
    await page.goto("/gas/moderation?q=Бригада%201", { waitUntil: "domcontentloaded" });
    await page.locator("main").waitFor();
    await expect(page.getByRole("searchbox", { name: "Поиск в очереди" })).toHaveValue("Бригада 1");
    await page
      .getByRole("link", { name: /^Табель/ })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/gas\/tabel/);
    await page.goBack();
    await expect(page.getByRole("searchbox", { name: "Поиск в очереди" })).toHaveValue("Бригада 1");
  });

  test("табель: фильтр в адресе переживает уход с экрана и «Назад»", async ({ page }) => {
    await open(page, "/gas/tabel?draft=true");
    const chip = page.getByText("Только непроверенные", { exact: true }).filter({ visible: true });
    await expect(chip.first()).toBeVisible();
    await page
      .getByRole("link", { name: /^Неделя/ })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/gas\/week/);
    await page.goBack();
    await expect(page).toHaveURL(/draft=true/);
    await expect(chip.first()).toBeVisible();
  });

  test("журнал: запись по номеру открывается и закрывается «Назад»", async ({ page }) => {
    await open(page, "/gas/entries");
    const first = page.getByText(/^ГЗ-\d{5}$/).first();
    const number = await first.innerText();
    await page.goto(`/gas/entries?q=${number}`, { waitUntil: "domcontentloaded" });
    await page.locator("main").waitFor();
    await page.getByText(number, { exact: true }).first().click();
    await expect(page).toHaveURL(/open=/);
    await page.goBack();
    await expect(page).not.toHaveURL(/open=/);
    await expect.poll(() => decodeURIComponent(page.url())).toContain(`q=${number}`);
  });
});
