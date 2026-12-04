/**
 * Газовое направление: учёт фактического времени бригад и недельный отчёт (ADR-043).
 *
 * Деньги здесь — целые рубли, а не копейки, как в остальной базе (docs/db/schema.md).
 * Так приходит отчёт заказчика: «44 847 ₽» без копеек, и сметные суммы он утверждает
 * тоже в рублях. Чтобы это не путалось с `fmtMoney(kopecks)`, у направления свой
 * форматтер `fmtRub` и своё имя поля — `amountRub`.
 */
import type { EstimateAddress } from "./estimate-labels";
import type { AutoDecision } from "./autopilot";
import type { EntryAccrual } from "./section-accrual";

/** Этапы проверки записи по ТЗ v1.0, п. 5.8 */
export type EntryStatus = "draft" | "pending" | "confirmed" | "rejected" | "clarify";

export const ENTRY_STATUS_LABEL: Record<EntryStatus, string> = {
  draft: "Черновик",
  pending: "Ожидает проверки",
  confirmed: "Подтверждено",
  rejected: "Отклонено",
  clarify: "Требует уточнения",
};

/** Откуда взялась запись: из фактического отчёта заказчика или придумана для демонстрации */
export type DataSource = "fact-report" | "mock";

export interface Group {
  id: string;
  /** «1. СТАЛЬНЫЕ» — подразделение в отчёте заказчика */
  name: string;
  code: string | null;
  excelRow: number | null;
}

export interface Brigade {
  id: string;
  groupId: string;
  name: string;
  code: string;
  excelRow: number | null;
  source: DataSource;
  /** Телефон бригады из справочника (F3); null — не указан */
  phone: string | null;
}

export interface Employee {
  id: string;
  brigadeId: string;
  name: string;
  /** Бригадир вводит время за бригаду; остальные только числятся в составе */
  isLead: boolean;
  /** Идентификатор в мессенджере MAX. Канал не подключён, поэтому значение помечено как имитация */
  maxId: string | null;
  excelRow: number | null;
  source: DataSource;
}

/** Объект работ. Имя `Object` занято языком, поэтому `WorkObject` (ТЗ, п. 6) */
export interface WorkObject {
  /** Статус фронтенд-макета; не отправляется отдельным серверным действием. */
  demoStatus?: "active" | "paused" | "completed";
  id: string;
  /** Анонимная подпись: населённый пункт, демо-улица, вид работ */
  label: string;
  settlement: string | null;
  workType: string | null;
  /** Адрес не единственный ключ: у объекта есть свой номер (ТЗ, п. 6) */
  code: string;
  source: DataSource;
  /** Адрес из шапки сметы (ADR-077); нет — объект заведён вручную или из выгрузки */
  address?: EstimateAddress | null;
  /** Номер сметы или КП, из которой создан объект: по нему ищутся дубли */
  estimateNumber?: string | null;
  /** Исходный файл сметы */
  sourceFileId?: string | null;
}

/** Подтверждённая стоимость работ объекта без материалов (ТЗ, п. 6) */
export interface Estimate {
  id: string;
  objectId: string;
  version: number;
  /** Стоимость работ без материалов, целые рубли */
  amountRub: number;
  status: "confirmed" | "manual-pending" | "missing";
  /** Откуда взята сумма: смета, ручной ввод менеджера, нет источника */
  origin: "estimate" | "manual" | "none";
  confirmedBy: string | null;
  confirmedAt: string | null;
  note: string | null;
  source: DataSource;
}

/** Факт времени по объекту за день */
export interface TimeEntry {
  id: string;
  /** Номер записи, который бригадир видит в боте: «ГЗ-00042» */
  number: string;
  day: string;
  brigadeId: string;
  employeeId: string | null;
  objectId: string;
  /** Минуты от полуночи; null — запись пришла из выгрузки без рамки смены */
  startMinutes: number | null;
  endMinutes: number | null;
  breakMinutes: number;
  /** Эффективные минуты: именно они считаются, а не округлённые часы */
  minutes: number;
  /** Подтверждённое начисление по объекту за этот день; null — суммы нет */
  amountRub: number | null;
  status: EntryStatus;
  createdBy: string;
  createdAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  comment: string | null;
  source: DataSource;
  /** Доходность часа из файла заказчика — для сверки расчёта с выгрузкой */
  revenueInFile?: number | null;
  excelRow?: number | null;
  /**
   * Сколько людей работало (ADR-056). В отчёте заказчика состава нет: у строк из выгрузки
   * поле пустое, и человеко-часы по ним не считаются, а не приравниваются к часам
   */
  headcount?: number | null;
  /** «У сотрудников разное время»: строки людей; тогда человеко-часы — их сумма */
  people?: PersonTime[] | null;
  /** Ключ отправки с телефона: повтор с тем же ключом возвращает ту же запись (1.4, 4) */
  clientKey?: string | null;
  /** Откуда пришла запись: форма бригадира, бот, менеджер, выгрузка заказчика */
  channel?: EntryChannel;
  /** Комментарий бригадира к записи; не путать с `comment` проверяющего */
  note?: string | null;
  /**
   * Решение автопилота при отправке (ADR-070): правило, версия, причины, выборка. В режиме
   * «Проверять всё» – тень для счётчика совпадения. Нет – запись не отправлялась при автопилоте
   */
  autoDecision?: AutoDecision | null;
  /** Раздел сметы объекта, по которому работала бригада (ADR-078); нет — запись по объекту */
  sectionKey?: string | null;
  /**
   * Тестовая запись для показа (ADR-100): вносит менеджер или администратор, видна меткой
   * «тест», удаляется одной кнопкой вместе с другими тестовыми
   */
  isTest?: boolean | null;
  /** Ответ бригадира «Работы по разделу закончены?»: null — вопрос пропущен */
  sectionDone?: boolean | null;
  /** Начисление по доле раздела при подтверждении; нет — сумма по старому правилу */
  accrual?: EntryAccrual | null;
}

/** Время одного человека при «у сотрудников разное время» */
export interface PersonTime {
  employeeId: string;
  startMinutes: number;
  endMinutes: number;
  breakMinutes: number;
  minutes: number;
}

export type EntryChannel = "web" | "bot" | "manager" | "import";

export const CHANNEL_LABEL: Record<EntryChannel, string> = {
  web: "Форма бригадира",
  bot: "Бот",
  manager: "Внёс менеджер",
  import: "Выгрузка заказчика",
};

/**
 * Назначение бригады на день: какие объекты у неё «на сегодня» (ADR-044, F3–F4). В выгрузке
 * заказчика назначений нет, поэтому все они демо-данные и помечены `source: "mock"`.
 */
export interface Assignment {
  brigadeId: string;
  day: string;
  objectIds: string[];
  source: DataSource;
}

export interface Review {
  id: string;
  entryId: string;
  /** answer — ответ бригадира на вопрос «На уточнении» */
  action: "confirm" | "reject" | "correct" | "clarify" | "answer";
  actor: string;
  at: string;
  comment: string | null;
  /** Что именно поправили: поле, было, стало */
  changes: { field: string; from: string; to: string }[];
}

export interface AuditLog {
  id: string;
  at: string;
  actor: string;
  action: string;
  entityId: string;
  detail: string;
}

/** prorab, supply, pto — роли модулей 2 и 3 (ADR-057) */
export type Role = "admin" | "manager" | "foreman" | "director" | "prorab" | "supply" | "pto";

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Администратор",
  manager: "Менеджер проверки",
  foreman: "Бригадир",
  director: "Руководитель",
  prorab: "Прораб",
  supply: "Снабженец",
  pto: "ПТО",
};

export interface User {
  id: string;
  name: string;
  role: Role;
  /** Бригада, за которую вводит время бригадир */
  brigadeId: string | null;
  /** Объекты, по которым бригадиру разрешено вводить время */
  allowedObjectIds: string[] | "all";
}

/** Признак, который видит проверяющий: пересечение, дубль, аномалия, нет суммы */
export type EntryFlag =
  | "no-amount"
  | "overlap"
  | "duplicate"
  | "repeat-visit"
  | "high-rate"
  | "multi-day-object"
  | "no-estimate"
  | "over-crew";

export const FLAG_LABEL: Record<EntryFlag, string> = {
  "no-amount": "Нет суммы",
  overlap: "Пересечение времени",
  duplicate: "Возможный дубль",
  "repeat-visit": "Повторный выезд",
  "high-rate": "Аномальная доходность",
  "multi-day-object": "Объект на несколько дней",
  "no-estimate": "Нет подтверждённой стоимости",
  "over-crew": "Состав больше бригады",
};
