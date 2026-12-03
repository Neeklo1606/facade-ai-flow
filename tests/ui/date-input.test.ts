/** Единое поле даты (ADR-095): разбор напечатанной даты и показ по-русски */
import { describe, expect, test } from "bun:test";
import { isoToRu, parseRuDate } from "@/components/ui/kit/date-input";

describe("поле даты", () => {
  test("понимает русский и ISO вид", () => {
    expect(parseRuDate("03.10.2026")).toBe("2026-10-03");
    expect(parseRuDate("3.10.26")).toBe("2026-10-03");
    expect(parseRuDate("3/10/2026")).toBe("2026-10-03");
    expect(parseRuDate("2026-10-03")).toBe("2026-10-03");
  });

  test("несуществующая или неполная дата не принимается", () => {
    expect(parseRuDate("31.02.2026")).toBeNull();
    expect(parseRuDate("12.13.2026")).toBeNull();
    expect(parseRuDate("03.10")).toBeNull();
    expect(parseRuDate("")).toBeNull();
  });

  test("показывает ISO как дд.мм.гггг", () => {
    expect(isoToRu("2026-09-28")).toBe("28.09.2026");
    expect(isoToRu("")).toBe("");
  });
});
