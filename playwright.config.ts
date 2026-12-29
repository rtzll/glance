import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:4187";
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.e2e.ts",
  use: { baseURL, reducedMotion: "reduce", timezoneId: "Europe/Berlin", trace: "retain-on-failure" },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1366, height: 768 },
        launchOptions: { args: ["--mute-audio"] },
      },
    },
    { name: "phone", use: devices["iPhone 13"], testIgnore: "**/touch.e2e.ts" },
  ],
  webServer: {
    command: "bun run build && bunx vite preview --host 127.0.0.1 --port 4187 --strictPort",
    url: baseURL,
  },
});
