# ADR-093. Без Lovable: свой сервер, своя сборка

Дата: 02.12.2026. Решение владельца: «всё, что связано с Lovable, устранить».

## Контекст

Lovable собирал демо из `main`, но публиковал только по кнопке Publish: после каждого
пуша демо отставало, пока владелец не нажмёт. Хостинг Lovable — Cloudflare за рубежом
(локализация, задача GAIKA-LG-05). Сборка зависела от пакета `@lovable.dev/vite-tanstack-config`,
часть пакетов в `bun.lock` качалась с зеркала npm Lovable.

## Решение

1. Сайт и демо — контейнер `demo` на своём сервере (`DEMO_DOMAIN`, сейчас
   gaika-demo.neeklo.ru), рабочий контур — `app` (`DOMAIN`, gaika.neeklo.ru). Выкладка
   `scripts/deploy-server.sh`, смена домена через deploy/.env (docs/runbook/shared-server.md).
2. `vite.config.ts` без пакета Lovable: те же плагины и настройки его обычного режима явно.
   Пресет Nitro по умолчанию `node-server`. Клиентская сборка побайтово совпала со сборкой
   через пакет (сверка хешей всех файлов `public`).
3. `bun.lock`: адреса зеркала `lovable-core-prod` заменены на registry.npmjs.org, контрольные
   суммы те же. Исключения пакетов Lovable из 24-часовой защиты в bunfig.toml убраны.
4. Удалены `src/lib/lovable-error-reporting.ts` (передача ошибок в редактор Lovable; свой
   `reportClientError` остаётся) и папка `.lovable`.
5. Демо больше не встраивается в чужие окна: `x-frame-options: SAMEORIGIN` и
   `frame-ancestors 'self'` для обоих контуров. Исключение было только ради редактора Lovable.
   Тест `security-headers.test.ts` изменён вместе с требованием.
6. Адрес по умолчанию для ссылок и canonical — https://gaika-demo.neeklo.ru.

## Что остаётся у владельца

Проект в аккаунте Lovable и опубликованный адрес facade-ai-flow.lovable.app: снять
публикацию и отвязать GitHub в настройках проекта Lovable (нужен вход владельца).
Исторические упоминания Lovable в docs/ и комментариях стилей оставлены как история.
