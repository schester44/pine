import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  // Bundle every dependency so the Docker image needs no node_modules for the worker.
  noExternal: [/.*/],
  external: ["pg-native"],
  // Bundled CommonJS dependencies use Node's CommonJS globals.
  banner: { js: 'import { createRequire as pineCreateRequire } from "node:module"; const require = pineCreateRequire(import.meta.url); const __filename = import.meta.filename; const __dirname = import.meta.dirname;' },
  format: ["esm"],
  target: "node22",
  splitting: false,
  sourcemap: true,
  clean: true,
});
