import { test, expect } from '@playwright/test';

const serverTime = Date.parse('2026-12-11T12:00:00Z');
async function fixture(page, enabled = true) {
  await page.addInitScript(() => {
    localStorage.setItem('tvz_fullsave', '{"legacy":"untouched"}');
    localStorage.setItem('tvz_player', '{"name":"Local Player","money":123}');
  });
  await page.route('**/announcement-fixture', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="th"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/assets/player.css"><body>
    <div id="appShell"><main id="baseView"><button id="play">เล่นต่อ</button><footer class="base-footer"></footer></main></div>
    <script type="module">
      import { installAnnouncements } from '/scr/ui/announcementsUI.js';
      import { initDialogs } from '/scr/ui/dialogs.js';
      import { state } from '/scr/core/state.js';
      initDialogs(()=>{window.fixtureModalOpen=state.modalOpen;});
      window.fixtureTime=0; window.fixtureEnabled=${enabled};
      window.startAnnouncements=()=>{window.stopAnnouncements=installAnnouncements({enabled:()=>window.fixtureEnabled,now:()=>window.fixtureTime});};
      window.startAnnouncements(); window.fixtureReady=true;
    </script></body></html>` }));
}

test('online announcements render as text, omit account credentials, throttle refresh and retain Legacy saves', async ({ page, context }) => {
  const errors = [], calls = [];
  page.on('pageerror', error => errors.push(error.message));
  await fixture(page);
  // Local HTTP fixture uses an ordinary HttpOnly cookie. Production's __Host
  // cookie correctly cannot be created on this insecure test origin.
  await context.addCookies([{ name: 'tvz_fixture_cookie', value: 'synthetic-not-a-real-session', url: 'http://127.0.0.1', httpOnly: true }]);
  let empty = false;
  const title = '<img src=x onerror="window.injected=true">';
  await page.route('**/api/events', route => {
    calls.push(route.request());
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ serverTime: serverTime + (empty ? 300000 : 0), events: empty ? [] : [
      { id: 'fixture-announcement', revision: 2, type: 'announcement', title, body: '<script>window.injected=true</script>\nข้อความจริง',
        severity: 'warning', startsAt: serverTime, endsAt: serverTime + 3600000 },
    ] }) });
  });
  await page.goto('/announcement-fixture');
  await expect(page.locator('#gameAnnouncements')).toHaveText('ประกาศจากเกม · 1');
  expect(calls).toHaveLength(1);
  expect(calls[0].headers().cookie).toBeUndefined();
  expect(calls[0].headers()['x-csrf-token']).toBeUndefined();
  expect(calls[0].headers()['x-player-id']).toBeUndefined();
  await page.locator('#gameAnnouncements').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => window.fixtureModalOpen)).toBe(true);
  await expect(page.locator('.announcement-card h3')).toHaveText(title);
  await expect(page.locator('.announcement-card img,.announcement-card script')).toHaveCount(0);
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.fixtureModalOpen)).toBe(false);
  await expect(page.locator('#gameAnnouncements')).toBeFocused();
  await page.evaluate(() => { for(let i=0;i<8;i++) window.dispatchEvent(new Event('zvt:content-network-ready')); });
  expect(calls).toHaveLength(1);
  await page.locator('#gameAnnouncements').click();
  empty = true;
  await page.evaluate(() => { window.fixtureTime=300000; window.dispatchEvent(new Event('zvt:content-network-ready')); });
  await expect(page.locator('#gameAnnouncements')).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(calls).toHaveLength(2);
  expect(await page.evaluate(() => ({ full: localStorage.getItem('tvz_fullsave'), player: localStorage.getItem('tvz_player') }))).toEqual({
    full: '{"legacy":"untouched"}', player: '{"name":"Local Player","money":123}',
  });
  expect(errors).toEqual([]);
});

test('Legacy never loads announcements and an unavailable public feed does not block play', async ({ page }) => {
  const calls = [];
  await fixture(page, false);
  await page.route('**/api/events', route => { calls.push(route.request().url()); return route.fulfill({ status: 503, body: 'unavailable' }); });
  await page.goto('/announcement-fixture');
  await page.waitForFunction(() => window.fixtureReady);
  expect(calls).toHaveLength(0);
  await expect(page.locator('#gameAnnouncements')).toHaveCount(0);
  await page.evaluate(() => { window.fixtureEnabled=true; window.startAnnouncements(); });
  await expect.poll(() => calls.length).toBe(1);
  await expect(page.locator('#gameAnnouncements')).toBeHidden();
  await expect(page.locator('#play')).toBeEnabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => window.stopAnnouncements());
  await expect(page.locator('#gameAnnouncements')).toHaveCount(0);
});
