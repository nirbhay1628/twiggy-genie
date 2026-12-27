import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/browser",
  use: {
    ...(process.env.CI ? {} : { channel: "msedge" }),
    baseURL: "http://localhost:3000",
    viewport: { width: 1440, height: 1000 },
  },
  webServer: {
    command: "node --experimental-strip-types services/server.ts",
    url: "http://localhost:3000/health",
    reuseExistingServer: false,
    env: {
      ENABLE_EVAL: "true",
      FIXED_NOW: "2026-12-27T07:00:00Z",
      MODEL_API_KEY: "",
      DATABASE_PATH: ".runtime/browser.db",
      SIMULATOR_INTERVAL_MS: "1000",
    },
  },
  reporter: "list",
});
