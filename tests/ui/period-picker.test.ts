/** Быстрые варианты периода (ADR-098): от «сегодня» данных, неделя с понедельника */
import { describe, expect, test } from "bun:test";
import { periodPresets, periodText } from "@/components/ui/kit/period-picker";

describe("выбор периода", () => {
  const today = "2026-12-03"; // четверг
  const by = (key: string) => periodPresets(today).find((p) => p.key === key)!.period;

  test("эта и прошлая неделя с понедельника, месяц целиком", () => {
    expect(by("week")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(by("last-week")).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(by("month")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(by("today")).toEqual({ from: today, to: today });
  });

  test("подпись: название варианта или даты", () => {
    expect(periodText({ from: "2026-11-30", to: "2026-12-06" }, today)).toBe("Эта неделя");
    expect(periodText({ from: "", to: "" }, today)).toBe("Все даты");
    expect(periodText({ from: "2026-09-28", to: "2026-10-03" }, today)).toBe("28.09–03.10");
    expect(periodText({ from: "2026-10-01", to: "" }, today)).toBe("с 01.10");
  });
});
