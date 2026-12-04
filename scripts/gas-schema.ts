/**
 * Записать миграцию модулей сервиса v1 из контрактов (ADR-060). Запуск: `bun run db:gas-schema`.
 * Повторный запуск перезаписывает те же файлы: миграции ещё не применялись ни к одной рабочей базе.
 */
import { writeFileSync } from "node:fs";
import {
  gasAccrualMigration,
  gasAutopilotMigration,
  gasIntakeMigration,
  gasMigration,
  gasT7Migration,
  gasTestEntriesMigration,
  gasWaveFMigration,
} from "./gas-ddl";

export const GAS_MIGRATION = "db/migrations/20261031100000_gas_service_v1.sql";
/** Табель T7 (ADR-061, 14): своя миграция поверх v1 */
export const GAS_T7_MIGRATION = "db/migrations/20261103100000_gas_tabel_t7.sql";
/** Волна F (ADR-062): телефон бригады */
export const GAS_WAVE_F_MIGRATION = "db/migrations/20261104100000_gas_wave_f.sql";
/** Автопилот (ADR-070): решение автопилота в записи */
export const GAS_AUTOPILOT_MIGRATION = "db/migrations/20261115100000_gas_autopilot.sql";

/** Папка смет (ADR-077): таблицы смет, версий, файлов, разделов и перенос из gas_state */
export const GAS_INTAKE_MIGRATION = "db/migrations/20261119100000_gas_estimate_intake.sql";

/** Доля выполнения раздела (ADR-078): назначения, история доли, начисление записи */
export const GAS_ACCRUAL_MIGRATION = "db/migrations/20261120100000_gas_section_accrual.sql";

/** Тестовые записи для показа (ADR-100): пометка записи времени */
export const GAS_TEST_MIGRATION = "db/migrations/20261204100000_gas_test_entries.sql";

writeFileSync(GAS_MIGRATION, gasMigration());
writeFileSync(GAS_TEST_MIGRATION, gasTestEntriesMigration());
writeFileSync(GAS_ACCRUAL_MIGRATION, gasAccrualMigration());
writeFileSync(GAS_INTAKE_MIGRATION, gasIntakeMigration());
writeFileSync(GAS_T7_MIGRATION, gasT7Migration());
writeFileSync(GAS_WAVE_F_MIGRATION, gasWaveFMigration());
writeFileSync(GAS_AUTOPILOT_MIGRATION, gasAutopilotMigration());
console.log(GAS_MIGRATION);
console.log(GAS_T7_MIGRATION);
console.log(GAS_WAVE_F_MIGRATION);
console.log(GAS_AUTOPILOT_MIGRATION);
console.log(GAS_INTAKE_MIGRATION);
console.log(GAS_ACCRUAL_MIGRATION);
console.log(GAS_TEST_MIGRATION);
