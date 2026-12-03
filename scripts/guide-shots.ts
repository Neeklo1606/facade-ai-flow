/**
 * Снимки шагов инструкции (ADR-096): `public/guide/<id>.webp` для каждого шага из
 * `src/lib/gas-ops/guide-steps.ts`. Снимает демо-сборку, а не рабочий контур.
 *
 * Запуск: собрать и поднять демо, затем снять.
 *   NITRO_PRESET=node-server bun run build
 *   PORT=4630 node .output/server/index.mjs
 *   GUIDE_SHOTS_BASE=http://localhost:4630 bun run guide:shots [id…]
 *
 * Каждый шаг снимается в чистом контексте браузера: роль выбирается на старте /gas, экран
 * готовится действиями шага (бот до отправки, открытая запись, меню выгрузки), кнопка из
 * «Куда нажать» обводится. Компьютер 1280×800, телефон 390×760 при плотности 2. Нужен cwebp.
 * Перед сохранением текст страницы проверяется на фамилии и улицы из исходного файла.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "@playwright/test";
import {
  GUIDE_SHOT_SIZE,
  GUIDE_STEPS,
  type GuidePrep,
  type GuideStep,
} from "../src/lib/gas-ops/guide-steps";

const base = process.env["GUIDE_SHOTS_BASE"] ?? "http://localhost:4630";
const out = "public/guide";
const only = new Set(process.argv.slice(2));
const FROZEN = new Set(["prorab", "supply", "pto"]);

/** Что не должно попасть на снимок: фамилии и улицы из исходного файла (как gas-shots) */
const FORBIDDEN = [
  "Кусей",
  "Козык",
  "Сыпченко",
  "Габдумаликов",
  "Залесский",
  "Вырвин",
  "Супрун",
  "Должиков",
  "Дзержинск",
  "Благодатн",
  "Ветеринарн",
  "Тоннельн",
  "Партизанск",
];

/** Обводка на снимке: толще подсветки тура, чтобы читалась в уменьшенном виде */
const SHOT_CSS = `
.guide-target, .guide-shot-spot {
  outline: 3px solid #ea580c !important;
  outline-offset: 3px !important;
  border-radius: 10px;
}
[data-sonner-toaster] { display: none !important; }
*, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; caret-color: transparent !important; }
`;

const tmp = mkdtempSync(join(tmpdir(), "guide-shots-"));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  ...(process.env["PW_CHROMIUM"] ? { executablePath: process.env["PW_CHROMIUM"] } : {}),
});

async function ready(page: Page) {
  await page.locator("main").waitFor();
  await page
    .locator("main [aria-busy='true'], main [aria-busy='']")
    .first()
    .waitFor({ state: "detached", timeout: 20_000 })
    .catch(() => undefined);
  await page.waitForTimeout(500);
}

async function prepare(page: Page, prep: GuidePrep | undefined) {
  if (!prep) return;
  if (prep.startsWith("bot-")) {
    const current = page.locator('[data-tour="bot"] [data-stage]');
    if (prep === "bot-start") return;
    await current.getByRole("button", { name: "Внести время" }).click();
    if (prep === "bot-objects") {
      await current.getByRole("button").filter({ hasText: /ул\./ }).first().waitFor();
      return;
    }
    await current.getByRole("button").filter({ hasText: /ул\./ }).first().click();
    await current.getByRole("button", { name: /^Сегодня/ }).click();
    const message = page.getByLabel("Сообщение боту: объект, день и время одной фразой");
    await message.fill("с 8 до 17");
    await message.press("Enter");
    await current.getByText(/Верно\?/).waitFor();
    if (prep === "bot-time") return;
    await current.getByRole("button", { name: "Верно" }).click();
    await current.getByRole("button", { name: /^60 мин/ }).click();
    await current.getByRole("button", { name: "Отправить", exact: true }).click();
    await current.getByText(/Отправлено\. Запись ГЗ-\d{5}/).waitFor();
    return;
  }
  if (prep === "review-open") {
    await page.locator("[data-queue-card]").first().click();
    await page.locator('[data-tour="review-confirm"]:visible').first().waitFor();
    return;
  }
  if (prep === "export-menu") {
    await page.locator('[data-tour="export"]:visible').first().click();
    await page.getByRole("menuitem", { name: /Excel утверждённый/ }).waitFor();
    return;
  }
  if (prep === "entries-search") {
    const number = await page
      .getByText(/^ГЗ-\d{5}$/)
      .first()
      .innerText();
    await page
      .getByRole("searchbox", { name: "Поиск по журналу" })
      .filter({ visible: true })
      .first()
      .fill(number)
      .catch(async () => {
        await page.getByLabel("Поиск по журналу").filter({ visible: true }).first().fill(number);
      });
    await page.waitForTimeout(400);
  }
}

/** Кнопка или ссылка из «Куда нажать»: обводится на снимке */
async function spot(page: Page, text: string): Promise<Locator | null> {
  const name = new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  for (const candidate of [
    page.getByRole("button", { name }),
    page.getByRole("link", { name }),
    page.getByRole("tab", { name }),
    page.getByRole("radio", { name }),
    page.getByText(text, { exact: true }),
  ]) {
    const visible = candidate.filter({ visible: true }).first();
    if (await visible.count()) return visible;
  }
  return null;
}

function tourTarget(step: GuideStep): string | null {
  if (!step.tour) return null;
  if (typeof step.tour === "string") return step.tour;
  return step.phone ? step.tour.mobile : step.tour.desktop;
}

const problems: string[] = [];
const made: string[] = [];

for (const step of GUIDE_STEPS) {
  if (only.size && !only.has(step.id)) continue;
  const size = step.phone ? GUIDE_SHOT_SIZE.phone : GUIDE_SHOT_SIZE.desktop;
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: step.phone ? 2 : 1,
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
    reducedMotion: "reduce",
  });
  const frozen = FROZEN.has(step.role);
  await context.addInitScript(
    ([unfreeze]) => {
      try {
        // Туры ролей не открываются сами: на снимке нужен экран, а не карточка тура
        localStorage.setItem(
          "gaika-tour-seen",
          JSON.stringify(["foreman", "manager", "director", "show"]),
        );
        localStorage.setItem("neeklo-fieldops-theme", "light");
        if (unfreeze) sessionStorage.setItem("gaika-gas-only", "0");
      } catch {
        // Хранилище недоступно: снимок будет с умолчаниями
      }
    },
    [frozen] as const,
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${step.id}: ошибка страницы ${error.message}`));
  try {
    await page.goto(`${base}/gas`, { waitUntil: "domcontentloaded" });
    await ready(page);
    await page.getByTestId(`gas-role-${step.role}`).first().click();
    await page.waitForURL((url) => url.pathname !== "/gas" && url.pathname !== "/gas/");
    await page.goto(`${base}${step.to}`, { waitUntil: "domcontentloaded" });
    await ready(page);
    await page.addStyleTag({ content: SHOT_CSS });
    await prepare(page, step.prep);

    const target = tourTarget(step);
    if (target) {
      const element = page.locator(`[data-tour="${target}"]`).filter({ visible: true }).first();
      if (await element.count())
        await element.evaluate((node) => node.classList.add("guide-target"));
    }
    if (step.spot) {
      const element = await spot(page, step.spot);
      if (element) {
        await element.scrollIntoViewIfNeeded();
        await element.evaluate((node) => node.classList.add("guide-shot-spot"));
      } else problems.push(`${step.id}: на экране нет «${step.spot}»`);
    }
    await page.waitForTimeout(300);

    const text = await page.locator("body").innerText();
    // Это наш экран? Порт мог занять другой сервер: адрес шага и оболочка контура на месте
    if (
      !new URL(page.url()).pathname.startsWith(step.to) ||
      !(await page.locator(".gas-shell").count())
    ) {
      problems.push(`${step.id}: открылся не экран шага, а ${page.url()}`);
    }
    const leaked = FORBIDDEN.filter((word) => text.includes(word));
    if (leaked.length) problems.push(`${step.id}: ${leaked.join(", ")}`);

    const png = join(tmp, `${step.id}.png`);
    await page.screenshot({ path: png });
    const webp = join(out, `${step.id}.webp`);
    execFileSync("cwebp", ["-quiet", "-q", "72", "-m", "6", png, "-o", webp]);
    made.push(`${webp} ${Math.round(statSync(webp).size / 1024)} КБ`);
  } catch (error) {
    problems.push(`${step.id}: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
  } finally {
    await context.close();
  }
}

await browser.close();
rmSync(tmp, { recursive: true, force: true });

for (const line of made) console.log(`снимок: ${line}`);
if (problems.length) {
  console.error("\nПроблемы:");
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`\nСнимков: ${made.length}, персональных данных на них нет.`);
