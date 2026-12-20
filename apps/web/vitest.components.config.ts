import { defineProject } from "vitest/config";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineProject({
  plugins: [react()],
  resolve: { tsconfigPaths: true },
  test: {
    name: "web-components",
    env: loadEnv("test", __dirname, ""),
    environment: "happy-dom",
    globals: true,
    include: ["**/*.ui.test.tsx"],
    exclude: ["node_modules/**", "dist/**"],
    setupFiles: [path.resolve(__dirname, "src/__testing__/setup-ui.ts")],
  },
});
