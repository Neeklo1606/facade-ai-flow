import { describe, expect, test } from "bun:test";
import {
  botReply,
  botStep,
  initialBotState,
  summaryOf,
  type BotContext,
  type BotEvent,
  type BotState,
} from "@/domain/gas-ops/bot-dialog";
import { channelReply } from "@/domain/gas-ops/max-link";
import type { SectionAssignment } from "@/domain/gas-ops/section-accrual";
import { awaitingTime } from "@/domain/gas-ops/tabel";
import { dayObjects } from "@/domain/gas-ops/view";

/**
 * Обратная связь 03.12: бригадир в MAX не мог отправить время, бот отвечал «Выберите раздел:
 * на объекте их несколько», а кнопок раздела не было. Табель после сметы и назначения
 * бригады оставался пустым без объяснения.
 */

const TODAY = "2026-12-02";

const assignment = (sectionKey: string, title: string, extra: Partial<SectionAssignment> = {}) =>
  ({
    id: `sa-${sectionKey}`,
    objectId: "obj-r5",
    sectionKey,
    title,
    brigadeId: "brg-a",
    from: "2026-12-01",
    to: null,
    by: "u-1",
    at: "2026-12-01T10:00",
    ...extra,
  }) satisfies SectionAssignment;

function context(sections: SectionAssignment[]): BotContext {
  let n = 0;
  const object = { id: "obj-r5", label: "ул. Раздольная, 5", code: "R5" };
  return {
    speakerName: "Алина",
    brigadeId: "brg-a",
    today: TODAY,
    yesterday: "2026-12-01",
    dayObjects: [object],
    allowed: [object, { id: "obj-x", label: "ул. Лесная, 1", code: "X1" }],
    entries: [],
    crewSize: 3,
    newKey: () => `key-${++n}`,
    sectionAssignments: sections,
  };
}

const key = (k: string): BotEvent => ({ type: "key", key: k });

function run(ctx: BotContext, events: BotEvent[], from?: BotState) {
  let state = from ?? initialBotState(ctx);
  let effect: unknown = null;
  for (const event of events) {
    const step = botStep(state, event, ctx);
    state = step.state;
    effect = step.effect;
  }
  return { state, effect };
}

const two = [
  assignment("s1", "Раздел 1. Монтаж газопровода"),
  assignment("s2:b", "Раздел 2. Испытания"),
];

describe("бот: раздел сметы", () => {
  test("несколько разделов: после дня бот спрашивает раздел кнопками", () => {
    const ctx = context(two);
    const { state } = run(ctx, [key("enter"), key("obj:obj-r5"), key("day:today")]);
    expect(state.stage.kind).toBe("section");
    const reply = botReply(state, ctx);
    expect(reply.text).toBe("Какой раздел сметы делали?");
    const ids = reply.groups.flatMap((g) => g.keys.map((k) => k.id));
    // «Назад» и «В начало» на каждом шаге (ADR-102)
    expect(ids).toEqual(["sec:s1", "sec:s2:b", "other", "back", "home"]);
  });

  test("выбранный раздел в сводке и в отправке, ключ с двоеточием цел", () => {
    const ctx = context(two);
    const { state, effect } = run(ctx, [
      key("enter"),
      key("obj:obj-r5"),
      key("day:today"),
      key("sec:s2:b"),
      key(`range:${8 * 60}-${16 * 60}`),
      key("break:30"),
      key("send"),
    ]);
    expect(state.stage.kind).toBe("sending");
    expect(effect).toMatchObject({ kind: "create", objectId: "obj-r5", sectionKey: "s2:b" });
    expect(summaryOf(state, ctx).rows).toContainEqual(["Раздел", "Раздел 2. Испытания"]);
  });

  test("один раздел: вопроса нет, раздел виден в сводке, порт подставит сам", () => {
    const ctx = context([two[0]!]);
    const { state } = run(ctx, [
      key("enter"),
      key("obj:obj-r5"),
      key("day:today"),
      key(`range:${8 * 60}-${16 * 60}`),
      key("break:30"),
    ]);
    expect(state.stage.kind).toBe("summary");
    expect(summaryOf(state, ctx).rows).toContainEqual(["Раздел", "Раздел 1. Монтаж газопровода"]);
    const sent = botStep(state, key("send"), ctx);
    expect(sent.effect).not.toHaveProperty("sectionKey");
  });

  test("без назначений разделов путь прежний", () => {
    const ctx = context([]);
    const { state } = run(ctx, [key("enter"), key("obj:obj-r5"), key("day:today")]);
    expect(state.stage.kind).toBe("time");
  });

  test("отказ порта о разделе: в MAX есть кнопка «Выбрать раздел»", () => {
    const ctx = context(two);
    let { state } = run(ctx, [key("enter"), key("obj:obj-r5"), key("day:today"), key("sec:s1")]);
    state = botStep(state, { type: "failed", message: "Выберите раздел." }, ctx).state;
    const reply = channelReply(botReply(state, ctx), state, ctx);
    expect(reply.buttons.map((b) => b.callback)).toEqual(["section", "retime", "other"]);
    const back = botStep(state, key("section"), ctx);
    expect(back.state.stage.kind).toBe("section");
  });

  test("смена объекта сбрасывает раздел", () => {
    const ctx = context(two);
    const { state } = run(ctx, [
      key("enter"),
      key("obj:obj-r5"),
      key("day:today"),
      key("sec:s1"),
      key("other"),
    ]);
    expect(state.draft.sectionKey).toBeNull();
  });
});

describe("объекты дня и «Ждём время»", () => {
  test("объект с назначенным разделом — первая кнопка бота", () => {
    const ids = dayObjects(
      {
        assignments: [],
        objects: [{ id: "obj-r5", label: "ул. Раздольная, 5" } as never],
        sectionAssignments: [two[0]!],
      },
      "brg-a",
      TODAY,
    ).map((o) => o.id);
    expect(ids).toEqual(["obj-r5"]);
  });

  test("назначено без записей — в списке; запись за неделю убирает объект", () => {
    const days = ["2026-11-30", "2026-12-01", TODAY];
    const base = { days, sectionAssignments: two, expected: [] };
    expect(awaitingTime({ ...base, entries: [] })).toEqual([
      {
        brigadeId: "brg-a",
        objectId: "obj-r5",
        sections: ["Раздел 1. Монтаж газопровода", "Раздел 2. Испытания"],
      },
    ]);
    const entry = {
      brigadeId: "brg-a",
      objectId: "obj-r5",
      day: TODAY,
      status: "pending" as const,
    };
    expect(awaitingTime({ ...base, entries: [entry] })).toEqual([]);
    expect(awaitingTime({ ...base, entries: [{ ...entry, status: "rejected" }] })).toHaveLength(1);
  });

  test("назначение после недели в список не попадает", () => {
    const later = assignment("s9", "Раздел 9", { from: "2026-12-10" });
    expect(
      awaitingTime({
        days: ["2026-12-01"],
        entries: [],
        sectionAssignments: [later],
        expected: [],
      }),
    ).toEqual([]);
  });
});
