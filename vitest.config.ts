import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts", "extensions/**/*.test.ts"],
    // CI runners are slow and uneven: a test's own waits (vi.waitFor, expect.poll) go up to 15 s,
    // so the default 5 s limit would cut them short before they can fail on their own terms.
    testTimeout: 30_000,
  },
});
