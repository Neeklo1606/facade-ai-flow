/**
 * Состояние экрана в адресе (ADR-096): вкладка, фильтры, поиск и открытая запись. Тогда
 * «Назад» и «Вперёд» браузера возвращают экран таким, каким его оставили, а ссылку на
 * отфильтрованный список можно переслать.
 *
 * Правило истории: вкладка и открытие записи кладут шаг в историю (их отменяют «Назад»),
 * поиск по буквам и соседняя запись по J/K заменяют текущий шаг, чтобы «Назад» не листал
 * каждую букву. Значение по умолчанию в адрес не пишется: чистый адрес экрана остаётся прежним.
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback } from "react";

export type SearchPatch = Record<string, string | boolean | undefined>;

/** Строка из адреса; число из адреса (`?q=42`) тоже строка */
export function searchText(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() ? value : undefined;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/** Значение из списка допустимых, иначе пусто: чужое значение в адресе не ломает экран */
export function searchOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

/** Дата `ГГГГ-ММ-ДД` из адреса */
export function searchDate(value: unknown): string | undefined {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

/** Одно значение адреса текущего экрана */
export function useSearchValue(key: string): string | undefined {
  return useRouterState({
    select: (s) => searchText((s.location.search as Record<string, unknown>)[key]),
  });
}

/**
 * Поменять несколько значений адреса разом. Пустое значение убирает ключ. Подсветка
 * `tour` одноразовая: при первом же действии человека она уходит из адреса
 */
export function useSearchPatch() {
  const navigate = useNavigate();
  return useCallback(
    (patch: SearchPatch, options: { replace?: boolean } = {}) => {
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => {
          const next: Record<string, unknown> = { ...prev };
          delete next["tour"];
          for (const [key, value] of Object.entries(patch)) {
            if (value === undefined || value === "" || value === false) delete next[key];
            else next[key] = value;
          }
          return next;
        },
        replace: options.replace ?? false,
        resetScroll: false,
      } as never);
    },
    [navigate],
  );
}
