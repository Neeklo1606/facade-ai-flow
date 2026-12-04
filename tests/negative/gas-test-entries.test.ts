import { describe, expect, test } from "bun:test";
import { getServerSnapshot } from "@/adapters/gas-ops/state";
import type { GasStore } from "@/adapters/gas-ops/store";
import { rowsToSnapshot, snapshotToRows } from "@/adapters/gas-ops/db-codec";
import { callGasMethod, GasAccessError } from "@/api/gas-ops-server";
import { removeTestEntries, testEntryCounts } from "@/domain/gas-ops/cleanup";
import { GasOpsError, type GasOpsSnapshot } from "@/ports/gas-ops";
import type { TimeEntry } from "@/domain/gas-ops/model";

/**
 * Тестовые записи для показа (ADR-100): менеджер и администратор вносят запись с пометкой,
 * бригадир не может; удаление одной кнопкой убирает только помеченные и их решения,
 * записи закрытой недели остаются. Пометка переживает запись в базу и чтение обратно.
 */
function memory(): GasStore & { now(): GasOpsSnapshot } {
  let state = structuredClone(getServerSnapshot());
  return {
    read: async () => state,
    update: async (change) => (state = change(state)),
    now: () => state,
  };
}

const FOREMAN = "u-foreman-1";

const input = (store: { now(): GasOpsSnapshot }, start: string, end: string, isTest = true) => ({
  day: store.now().today,
  brigadeId: "brg-1",
  employeeId: null,
  objectId: "obj-m1",
  start,
  end,
  breakMinutes: 0,
  submit: true,
  isTest,
});

async function refusal(run: () => Promise<unknown>): Promise<string | number | null> {
  try {
    await run();
    return null;
  } catch (error) {
    if (error instanceof GasAccessError) return error.status;
    if (error instanceof GasOpsError) return error.code;
    throw error;
  }
}

describe("тестовые записи для показа", () => {
  test("менеджер вносит запись с пометкой, бригадир — нет", async () => {
    const store = memory();
    const created = (await callGasMethod({
      store,
      userId: "u-manager",
      method: "createEntry",
      args: [input(store, "5:00", "6:00")],
    })) as TimeEntry;
    expect(created.isTest).toBe(true);
    const plain = (await callGasMethod({
      store,
      userId: "u-manager",
      method: "createEntry",
      args: [input(store, "6:00", "6:30", false)],
    })) as TimeEntry;
    expect(plain.isTest).toBeUndefined();
    expect(
      await refusal(() =>
        callGasMethod({
          store,
          userId: FOREMAN,
          method: "createEntry",
          args: [input(store, "4:00", "4:30")],
        }),
      ),
    ).toBe("not-allowed");
  });

  test("удаление одной кнопкой: только помеченные, бригадир и руководитель не могут", async () => {
    const store = memory();
    const before = store.now().entries.length;
    for (const [start, end] of [
      ["5:00", "6:00"],
      ["6:00", "6:30"],
    ] as const) {
      await callGasMethod({
        store,
        userId: "u-admin",
        method: "createEntry",
        args: [input(store, start, end)],
      });
    }
    const test = store.now().entries.find((e) => e.isTest)!;
    await callGasMethod({
      store,
      userId: "u-manager",
      method: "review",
      args: [{ id: test.id, action: "confirm" }],
    });
    expect(store.now().reviews.some((r) => r.entryId === test.id)).toBe(true);
    for (const userId of [FOREMAN, "u-director"]) {
      expect(
        await refusal(() =>
          callGasMethod({ store, userId, method: "deleteTestEntries", args: [] }),
        ),
      ).toBe(403);
    }
    const result = await callGasMethod({
      store,
      userId: "u-manager",
      method: "deleteTestEntries",
      args: [],
    });
    expect(result).toEqual({ removed: 2, locked: 0 });
    expect(store.now().entries).toHaveLength(before);
    expect(store.now().entries.some((e) => e.isTest)).toBe(false);
    expect(store.now().reviews.some((r) => r.entryId === test.id)).toBe(false);
    expect(store.now().audit[0]!.action).toBe("entry.test-delete");
  });

  test("запись закрытой недели остаётся, её число в ответе", () => {
    const base = getServerSnapshot();
    const days = [...new Set(base.entries.map((e) => e.day))];
    const closed = days[0]!;
    const a = base.entries.find((e) => e.day === closed)!;
    const b = base.entries.find((e) => e.day !== closed)!;
    const snapshot = {
      ...base,
      entries: base.entries.map((e) =>
        e.id === a.id || e.id === b.id ? { ...e, isTest: true } : e,
      ),
    };
    const locked = (day: string) => day === closed;
    expect(testEntryCounts(snapshot, locked)).toEqual({ removable: 1, locked: 1 });
    const result = removeTestEntries(snapshot, locked);
    expect(result.removed).toBe(1);
    expect(result.locked).toBe(1);
    expect(result.snapshot.entries.some((e) => e.id === a.id)).toBe(true);
    expect(result.snapshot.entries.some((e) => e.id === b.id)).toBe(false);
  });

  test("пометка переживает запись в базу и чтение", () => {
    const base = getServerSnapshot();
    const snapshot = {
      ...base,
      entries: [{ ...base.entries[0]!, isTest: true }, ...base.entries.slice(1)],
    };
    const back = rowsToSnapshot(snapshotToRows(snapshot));
    expect(back.entries[0]!.isTest).toBe(true);
    expect(back.entries[1]!.isTest).toBeUndefined();
  });
});
