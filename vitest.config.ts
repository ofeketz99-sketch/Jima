import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Only this checkout's tests, not copies inside git worktrees or build output.
    include: ["tests/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/.claude/**", "dist/**", "demo-dist/**"],
    coverage: { reporter: ["text", "json-summary"] },
  },
});
