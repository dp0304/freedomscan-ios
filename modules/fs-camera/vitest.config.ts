import { defineConfig } from "vitest/config";

// pnpm exec vitest run --config modules/fs-camera/vitest.config.ts
export default defineConfig({
  cacheDir: "../../node_modules/.vite", // no node_modules folder in here
  test: { root: import.meta.dirname, include: ["test/**/*.test.ts"], environment: "node" },
});
