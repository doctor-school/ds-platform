import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Unit + component config for `@ds/product-model` (053), the shared convention of
// apps/docs/content/architecture/component-testing.md.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["node_modules", "dist"],
    setupFiles: ["./vitest.setup.ts"],
  },
});
