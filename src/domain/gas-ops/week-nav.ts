/**
 * Прошлые недели табеля (ADR-099). Записи хранятся все, неделя снимка — только окно
 * «сейчас». Прошлая неделя считается из тех же записей: понедельник в адресе, суббота
 * и дни по правилу отчёта заказчика (`weekOf`). Вперёд текущей недели не листается,
 * назад — до недели самой ранней записи.
 */
import { weekOf } from "./pilot";

export interface ReportWeek {
  from: string;
  to: string;
  days: string[];
}

export interface WeekNav {
  week: ReportWeek;
  /** Открыта текущая неделя: ввод времени и «Ждём время» только в ней */
  current: boolean;
  /** Понедельник прошлой недели, если в ней могут быть записи */
  prev: string | null;
  /** Понедельник следующей недели; null — открыта текущая */
  next: string | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function shiftWeek(from: string, weeks: number): string {
  const at = Date.parse(`${from}T00:00:00Z`) + weeks * 7 * 24 * 60 * 60 * 1000;
  return new Date(at).toISOString().slice(0, 10);
}

/** Понедельник недели, если строка — настоящая дата; иначе null */
export function mondayOf(day: string | undefined): string | null {
  if (!day || !ISO.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return null;
  return weekOf(day).from;
}

export function weekNav(input: {
  current: ReportWeek;
  /** Понедельник из адреса: `?week=2026-11-23` */
  requested?: string | undefined;
  /** Самый ранний день записей; null — записей нет */
  firstDay: string | null;
}): WeekNav {
  const { current } = input;
  const earliest = mondayOf(input.firstDay ?? undefined);
  const floor = earliest && earliest < current.from ? earliest : current.from;
  const asked = mondayOf(input.requested);
  // Только понедельник прошлой недели с записями; будущая, раньше первой записи, не понедельник
  // и мусор — текущая неделя
  const past =
    asked !== null && asked === input.requested && asked < current.from && asked >= floor;
  const week = past ? weekOf(asked) : current;
  return {
    week,
    current: !past,
    prev: week.from > floor ? shiftWeek(week.from, -1) : null,
    next: past ? shiftWeek(week.from, 1) : null,
  };
}

/** Самый ранний день записей: от него открываются прошлые недели */
export function firstEntryDay(entries: readonly { day: string }[]): string | null {
  let first: string | null = null;
  for (const e of entries) if (first === null || e.day < first) first = e.day;
  return first;
}

/** Подпись «23.11 – 28.11.2026» */
export function weekLabel(week: { from: string; to: string }): string {
  const short = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
  return `${short(week.from)} – ${short(week.to)}.${week.to.slice(0, 4)}`;
}
