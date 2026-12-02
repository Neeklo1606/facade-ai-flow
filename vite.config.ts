/**
 * Сборка ГАЙКИ без Lovable (02.12.2026). Раньше конфиг давал пакет
 * @lovable.dev/vite-tanstack-config; здесь те же настройки его не-песочничного режима, явно:
 * Tailwind, пути tsconfig, TanStack Start (запрет серверного кода в клиенте), Nitro только при
 * сборке, React, VITE_* в import.meta.env, LightningCSS, алиас @, один React.
 * Отличие одно: пресет Nitro по умолчанию node-server (свой сервер), а не cloudflare-module.
 * Переопределить: NITRO_PRESET=… bun run build.
 */
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";
import type { Plugin } from "vite";

/**
 * Витрина дизайн-системы — внутренний инструмент команды, в продукт она не едет (TASK-A5, п. 1).
 * В production-сборке модуль маршрута подменяется заглушкой: галерея виджетов не попадает
 * в бандл, а сам адрес отвечает экраном «Раздел не найден».
 * Собрать витрину намеренно: KEEP_DESIGN_SYSTEM=1 bun run build.
 */
function excludeDesignSystem(): Plugin {
  const stub = [
    'import { createFileRoute, notFound } from "@tanstack/react-router";',
    'export const Route = createFileRoute("/design-system")({',
    "  beforeLoad: () => {",
    "    throw notFound();",
    "  },",
    "});",
  ].join("\n");

  return {
    name: "neeklo:exclude-design-system",
    enforce: "pre",
    apply: "build",
    load(id) {
      if (process.env["KEEP_DESIGN_SYSTEM"] === "1") return null;
      return id.includes("/routes/design-system.tsx") ? stub : null;
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const envDefine: Record<string, string> = {};
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), "VITE_"))) {
    envDefine[`import.meta.env.${key}`] = JSON.stringify(value);
  }
  return {
    define: envDefine,
    css: { transformer: "lightningcss" },
    resolve: {
      alias: { "@": `${process.cwd()}/src` },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ],
      ignoreOutdatedRequests: true,
    },
    server: { host: "::", port: 8080 },
    plugins: [
      tailwindcss(),
      tsConfigPaths({ projects: ["./tsconfig.json"] }),
      tanstackStart({
        importProtection: {
          behavior: "error",
          client: { files: ["**/server/**"], specifiers: ["server-only"] },
        },
        // Серверный вход — src/server.ts (обёртка ошибок SSR)
        server: { entry: "server" },
      }),
      ...(command === "build" ? [nitro({ defaultPreset: "node-server" })] : []),
      viteReact(),
      excludeDesignSystem(),
    ],
  };
});
