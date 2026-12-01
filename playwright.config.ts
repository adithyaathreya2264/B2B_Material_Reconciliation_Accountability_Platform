import { defineConfig } from "@playwright/test";
export default defineConfig({
  captureGitInfo: { commit: false, diff: false },
  testDir: "./tests/e2e", fullyParallel: false, workers: 1, timeout: 240000,
  expect: { timeout: 20000 }, retries: 0,
  reporter: [["line"], ["json", { outputFile: process.env.UI_REPORT_FILE ?? "docs/evidence/ui-tests.json" }]],
  use: { baseURL: "http://localhost:3000", channel: "chrome", headless: true, actionTimeout: 20000, navigationTimeout: 30000, viewport: { width: 1440, height: 1000 }, trace: "off", screenshot: "off", video: "off" },
});
