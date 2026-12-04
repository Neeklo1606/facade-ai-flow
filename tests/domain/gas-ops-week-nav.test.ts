import { describe, expect, test } from "bun:test";
import { getServerSnapshot } from "@/adapters/gas-ops/state";
import type { GasStore } from "@/adapters/gas-ops/store";
import { ExportRequestError, gasExportFromStore } from "@/api/gas-export";
import { weekOf } from "@/domain/gas-ops/pilot";
import { firstEntryDay, mondayOf, weekLabel, weekNav } from "@/domain/gas-ops/week-nav";

/**
 * Прошлые недели табеля (ADR-099): неделя из адреса, стрелки назад до первой записи и вперёд
 * до текущей, выгрузка прошлой недели на сервере
 */

const current = weekOf("2026-12-02"); // 30.11 – 05.12

describe("неделя табеля", () => {
  test("без адреса — текущая, назад до недели первой записи, вперёд некуда", () => {
    const nav = weekNav({ current, firstDay: "2026-11-18" });
    expect(nav.current).toBe(true);
    expect(nav.week).toEqual(current);
    expect(nav.prev).toBe("2026-11-23");
    expect(nav.next).toBeNull();
  });

  test("прошлая неделя: дни пн–сб, стрелка вперёд, назад до первой записи", () => {
    const nav = weekNav({ current, requested: "2026-11-23", firstDay: "2026-11-18" });
    expect(nav.current).toBe(false);
    expect(nav.week.from).toBe("2026-11-23");
    expect(nav.week.to).toBe("2026-11-28");
    expect(nav.week.days).toHaveLength(6);
    expect(nav.prev).toBe("2026-11-16");
    expect(nav.next).toBe("2026-11-30");
    const first = weekNav({ current, requested: "2026-11-16", firstDay: "2026-11-18" });
    expect(first.prev).toBeNull();
  });

  test("будущая неделя, не понедельник, раньше первой записи и мусор — текущая", () => {
    for (const requested of ["2026-12-07", "2026-11-25", "2020-01-06", "вчера", "2026-13-40"]) {
      const nav = weekNav({ current, requested, firstDay: "2026-11-18" });
      expect(nav.current).toBe(true);
      expect(nav.week.from).toBe(current.from);
    }
  });

  test("записей нет — листать некуда", () => {
    const nav = weekNav({ current, firstDay: null });
    expect(nav.prev).toBeNull();
    expect(nav.next).toBeNull();
  });

  test("подписи и первый день", () => {
    expect(weekLabel(current)).toBe("30.11 – 05.12.2026");
    expect(mondayOf("2026-12-06")).toBe("2026-11-30"); // воскресенье — к прошедшей неделе
    expect(firstEntryDay([{ day: "2026-11-20" }, { day: "2026-11-18" }])).toBe("2026-11-18");
    expect(firstEntryDay([])).toBeNull();
  });
});

describe("выгрузка прошлой недели из хранилища", () => {
  const base = getServerSnapshot();
  const prevFrom = weekOf(base.week.from).from;
  const lastWeekDay = (() => {
    const d = new Date(`${prevFrom}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 5); // среда прошлой недели
    return d.toISOString().slice(0, 10);
  })();
  const lastWeekFrom = weekOf(lastWeekDay).from;
  const moved = base.entries[0]!;
  const snapshot = {
    ...base,
    entries: [{ ...moved, id: "e-last-week", day: lastWeekDay }, ...base.entries],
  };
  const store: GasStore = {
    read: async () => snapshot,
    update: async () => {
      throw new Error("выгрузка не пишет в хранилище");
    },
  };

  test("прошлая неделя с записями отдаётся файлом, её дни в имени", async () => {
    const result = await gasExportFromStore({
      store,
      userId: "u-manager",
      request: { kind: "draft", weekFrom: lastWeekFrom, version: null },
    });
    expect(String.fromCharCode(result.file[0]!, result.file[1]!)).toBe("PK");
    const [, mm, dd] = lastWeekFrom.split("-");
    expect(result.fileName).toContain(`${dd}.${mm}`);
  });

  test("неделя раньше первой записи и будущая — 404", async () => {
    for (const weekFrom of ["2020-01-06", "2099-01-05"]) {
      const error = await gasExportFromStore({
        store,
        userId: "u-manager",
        request: { kind: "draft", weekFrom, version: null },
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ExportRequestError);
      expect((error as ExportRequestError).status).toBe(404);
    }
  });
});
