import { defineConfig, devices } from "@playwright/test";

// Explicit localhost development only. This harness does not sign or modify
// the production release and cannot enable Mock through a public query string.
export default defineConfig({
  testDir: "tests", testMatch: "banner-ads.spec.js", timeout: 30000,
  workers: 2,
  use: { baseURL: "http://127.0.0.1:4187", screenshot: "only-on-failure", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1366, height: 850 }, launchOptions: { executablePath: process.env.CHROMIUM_PATH } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, launchOptions: { executablePath: process.env.CHROMIUM_PATH } } },
    { name: "ipad", use: { ...devices["iPad Pro 11 landscape"], browserName: "webkit", launchOptions: { executablePath: process.env.WEBKIT_PATH } } },
    { name: "landscape", use: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, launchOptions: { executablePath: process.env.CHROMIUM_PATH } } },
  ],
  webServer: { command: "node scripts/serve.mjs", env: { PORT: "4187", ZVT_LOCAL_DEVELOPMENT: "1" }, url: "http://127.0.0.1:4187" },
});
