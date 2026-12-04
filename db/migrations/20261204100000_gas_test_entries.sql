-- migrate:up
-- Тестовые записи для показа (ADR-100): пометка записи времени.
-- Сгенерировано scripts/gas-schema.ts из src/contracts/gas.ts. Не редактировать вручную.

alter table gas_time_entries add column "is_test" boolean;
comment on column gas_time_entries."is_test" is 'тестовая запись для показа: удаляется одной кнопкой (ADR-100)';

-- migrate:down
alter table gas_time_entries drop column if exists "is_test";
