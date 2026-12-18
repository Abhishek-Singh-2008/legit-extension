import { defineConfig } from "vitest/config";
import { resolve } from "path";

// Separate from vite.config.ts so tests don't trigger the extension build plugins.
export default defineConfig({
  resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    setupFiles: ["tests/setup.ts"],
  },
});
