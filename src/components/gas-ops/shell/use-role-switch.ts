import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { ROLE_LABEL, useGasActions, useGasUsers, type Role } from "@/api/gas-ops";
import { gasScreen, ROLE_HOME } from "@/lib/gas-ops/screens";
import { toast } from "@/lib/toast";

/**
 * Смена роли (F1): вход за человека этой роли, переход на стартовый экран роли и тост
 * «Вы смотрите как …». Права остаются мок-ограничением порта, как в ADR-043.
 */
export function useRoleSwitch(): (
  role: Role,
  options?: { stay?: boolean; quiet?: boolean },
) => Promise<boolean> {
  const users = useGasUsers();
  const actions = useGasActions();
  const navigate = useNavigate();
  return useCallback(
    async (role, options) => {
      const user = users.find((u) => u.role === role);
      if (!user) return false;
      const result = await actions.signIn(user.id);
      if (!result.ok) {
        toast.error(result.message);
        return false;
      }
      if (!options?.stay) void navigate({ to: gasScreen(ROLE_HOME[role]).to });
      // Короткое подтверждение: полоса показа и аватар и так говорят, чьими глазами смотрим (L3)
      // Тур говорит о роли сам в подсказке шага: тост закрыл бы её на телефоне
      // На телефоне тост ложился на «Далее» тура и панель «Принять» (проверка 04.12): там роль
      // видна в шапке, тост не нужен
      const phone =
        typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
      if (!options?.quiet && !phone)
        toast.success(`Вы смотрите как ${ROLE_LABEL[role].toLowerCase()}`, { duration: 2000 });
      return true;
    },
    [users, actions, navigate],
  );
}
