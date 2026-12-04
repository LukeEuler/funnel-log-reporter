import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "../web/dist", emptyOutDir: true },
  server: {
    port: 5173,
    // Preserve the browser Host/Origin pair for Go's same-origin write checks.
    proxy: {
      "/api": {
        target: process.env.FUNNEL_API_TARGET || "http://127.0.0.1:9527",
        changeOrigin: false,
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    restoreMocks: true,
  },
});
