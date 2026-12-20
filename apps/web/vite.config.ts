import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { defineConfig } from "vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    port: process.env.PORT ? parseInt(process.env.PORT) : 3000,
    host: true,
    allowedHosts: true,
  },
  plugins: [
    tanstackStart(),
    nitro({ rollupConfig: { external: ["@opentelemetry/api", "@prisma/client"] } } as Parameters<typeof nitro>[0]),
    viteReact(),
    tailwindcss(),
  ],
  ssr: {
    external: ["@prisma/client", "@opentelemetry/api"],
  },
  build: {
    rollupOptions: {
      external: ["@opentelemetry/api"],
    },
  },
  optimizeDeps: {
    exclude: ["@prisma/client", "prisma"],
  },
});
