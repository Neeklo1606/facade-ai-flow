import { describe, expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { GUIDE_SECTIONS, GUIDE_STEPS, guideShot } from "@/lib/gas-ops/guide-steps";
import { defaultGuideTab, guideTabsFor } from "@/components/gas-ops/start/guide-tabs";
import { GAS_SCREENS, ROLE_ORDER } from "@/lib/gas-ops/screens";

/**
 * Инструкция по ролям (ADR-096). Проверяется то, что молча разойдётся с продуктом: у каждой
 * роли демо своя вкладка с 4–7 шагами, у шага три строки и снимок в public/guide, адрес шага
 * ведёт на существующий экран, маршрут показа говорит, как вернуться к записи.
 */

describe("инструкция по ролям", () => {
  test("вкладка на каждую роль демо и маршрут показа", () => {
    expect(GUIDE_SECTIONS.map((s) => s.tab)).toEqual(["show", ...ROLE_ORDER]);
  });

  test("у роли 4–7 шагов, у показа 7: бот, проверка, принять, табель, неделя, Excel, возврат", () => {
    for (const section of GUIDE_SECTIONS) {
      expect(section.steps.length, section.label).toBeGreaterThanOrEqual(4);
      expect(section.steps.length, section.label).toBeLessThanOrEqual(7);
    }
    const show = GUIDE_SECTIONS.find((s) => s.tab === "show")!;
    expect(show.steps.map((s) => s.to.split("?")[0])).toEqual([
      "/gas/foreman",
      "/gas/moderation",
      "/gas/moderation",
      "/gas/tabel",
      "/gas/week",
      "/gas/tabel",
      "/gas/entries",
    ]);
    for (const step of show.steps) expect(step.back?.length ?? 0, step.id).toBeGreaterThan(20);
  });

  test("шаг: что сделать, куда нажать, что получится; адрес ведёт на экран", () => {
    const paths = new Set(GAS_SCREENS.map((screen) => screen.to));
    for (const step of GUIDE_STEPS) {
      expect(step.title.length, step.id).toBeGreaterThan(5);
      expect(step.where.length, step.id).toBeGreaterThan(10);
      expect(step.result.length, step.id).toBeGreaterThan(10);
      expect(paths.has(step.to.split("?")[0]!), `${step.id}: ${step.to}`).toBe(true);
      // «Открыть этот экран» подсвечивает цель: элемент data-tour или кнопку по надписи
      expect(!!step.tour || !!step.spot, `${step.id}: нечего подсветить`).toBe(true);
    }
  });

  test("у каждого шага снимок в public/guide, не тяжелее 200 КБ", () => {
    const ids = GUIDE_STEPS.map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of GUIDE_STEPS) {
      const file = `public${guideShot(step)}`;
      expect(existsSync(file), file).toBe(true);
      expect(statSync(file).size, file).toBeLessThan(200 * 1024);
    }
  });

  test("тексты без длинного тире и эмодзи", () => {
    const text = GUIDE_SECTIONS.flatMap((s) => [
      s.label,
      s.intro,
      ...s.steps.flatMap((step) => [step.title, step.where, step.result, step.back ?? ""]),
    ]).join("\n");
    expect(text).not.toContain("—");
    expect(/\p{Extended_Pictographic}/u.test(text)).toBe(false);
  });

  test("вкладки по контуру: показа нет без демо, снабжения и ПТО нет у заказчика", () => {
    const demo = guideTabsFor({ show: true, frozenRoles: true }).map((t) => t.key);
    expect(demo).toEqual(["show", ...ROLE_ORDER, "calc"]);
    const working = guideTabsFor({ show: false, frozenRoles: false }).map((t) => t.key);
    expect(working).toEqual(["foreman", "manager", "director", "admin", "calc"]);
    // Без выбора в адресе открывается вкладка своей роли
    expect(defaultGuideTab("director", guideTabsFor({ show: true, frozenRoles: true }))).toBe(
      "director",
    );
    expect(defaultGuideTab("supply", guideTabsFor({ show: false, frozenRoles: false }))).toBe(
      "foreman",
    );
  });
});
