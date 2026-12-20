import { defineProject } from "vitest/config";
import { loadEnv } from "vite";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineProject({
  resolve: { tsconfigPaths: true },
  test: {
    env: loadEnv("test", path.resolve(__dirname, "../web"), ""),
    environment: "node",
    globals: true,
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**"],
  },
});
