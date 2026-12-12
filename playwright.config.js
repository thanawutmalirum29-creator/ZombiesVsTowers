import { defineConfig, devices } from "@playwright/test";

const chromiumLaunch = { executablePath: process.env.CHROMIUM_PATH };

export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.js",
  timeout: 20000,
  use: {
    baseURL: "http://127.0.0.1:4173",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { launchOptions: chromiumLaunch, viewport: { width: 1366, height: 850 } } },
    { name: "mobile", use: { launchOptions: chromiumLaunch, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    {
      name: "ipad",
      testMatch: ["saved-teams.spec.js", "lobby.spec.js", "play.spec.js", "layout.spec.js", "autoplay.spec.js", "unit-art.spec.js", "zombie-attacks.spec.js", "zombie-deaths.spec.js", "online-account.spec.js", "announcements.spec.js", "authoritative-battle.spec.js", "battle-version-recovery.spec.js", "player-canary.spec.js", "rewarded-offers.spec.js", "rewarded-battle.spec.js", "banner-ads.spec.js"],
      use: { ...devices["iPad Pro 11 landscape"], browserName: "webkit", launchOptions: { executablePath: process.env.WEBKIT_PATH } },
    },
  ],
  webServer: {
    command: "npm run build && npm run dev",
    env: { PORT: "4173", SERVE_DIST: "1", ZVT_LOCAL_DEVELOPMENT: "1" },
    url: "http://127.0.0.1:4173",
  },
});
