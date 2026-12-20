import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  noExternal: ["@pine/budget", "@pine/budget-server", "@pine/db", "@pine/queues", "@pine/observe"],
  // Bundled CommonJS dependencies use Node's CommonJS globals.
  banner: { js: 'import { createRequire as pineCreateRequire } from "node:module"; const require = pineCreateRequire(import.meta.url); const __filename = import.meta.filename; const __dirname = import.meta.dirname;' },
  format: ["esm"],
  target: "node22",
  splitting: false,
  sourcemap: true,
  clean: true,
});
