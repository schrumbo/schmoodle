import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["tests/live/**/*.live.ts"], fileParallelism: false, testTimeout: 30000 },
});
