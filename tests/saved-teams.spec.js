import { test, expect } from "@playwright/test";

// The saved-team suite exercises real UI transactions and reloads on all devices.
// Give the whole journey a bounded budget, while keeping individual clicks bounded.
test.describe.configure({ timeout: 60000 });
test.use({ actionTimeout: 15000 });

const rowKey = "tvz_local_player";
async function seed(page) {
  await page.addInitScript(key => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({
    balance_version: 3, diamonds: 140, money: 2000, tower_inventory: { healer: 1, rapid: 1 },
    modules: {stock: {optics: 1}}, placed_towers: [{type:"soldier",level:3,slotIndex:1,totalInvest:40}],
    }));
  }, rowKey);
  await page.goto("/");
  await expect(page.locator("#deployBtn")).toBeEnabled();
}

test("team editor reserves, upgrades, equips, moves and reloads an inactive team", async ({ page }) => {
  await seed(page);
  const open = page.locator("#baseView [data-action=teams]");
  await open.click();
  const editor = page.locator("#savedTeams");
  const tab = id => editor.locator(`[data-team="${id}"]`);
  const tile = i => editor.locator(`[data-slot="${i}"]`);
  await expect(tab(1)).toHaveAttribute("data-active","");
  await expect(tab(4)).toContainText("40");
  await expect(tab(5)).toContainText("100");
  await tab(2).click();
  await tile(6).click();
  await page.locator("#towerList [data-place=rapid]").click();
  await tile(6).click();
  const inspect = page.locator("#towerInspectPopup");
  await inspect.locator("#popupUpgradeBtn").click();
  await expect(inspect.locator("#inspectTitle")).toContainText("Lv.2");
  await inspect.locator("[data-loadout]").click();
  const loadout = page.locator("#towerLoadout");
  await loadout.locator("[data-equip=optics]").click();
  await expect(loadout.locator("[data-equip=optics]")).toHaveAttribute("aria-pressed","true");
  await loadout.locator("#closeTowerLoadout").click();
  await inspect.locator("[data-formation=move]").click();
  const picker = page.locator("#towerFormation");
  await picker.locator("[data-destination='3']").click();
  await picker.locator(".choice-confirm").click();
  await inspect.locator("#popupCloseBtn").click();
  await expect(tile(3)).toContainText("Lv.2");
  await page.reload();
  await open.click();
  await expect(tab(1)).toHaveAttribute("data-active","");
  await tab(2).click();
  await expect(tile(3)).toContainText("Lv.2");
  await expect(tile(3).locator(".module-art")).toBeVisible();
});

test("renamed teams activate, survive reload, and preview the removal refund", async ({ page }, info) => {
  await seed(page);
  await page.evaluate(async () => {
    const { api } = await import("/scr/systems/api.js");
    await api.placeTower("rapid",3,{team:2});
    await api.upgradeTower(3,{team:2});
    await api.equipModule(3,"utility","optics",{team:2});
  });
  const open = page.locator("#baseView [data-action=teams]");
  const editor = page.locator("#savedTeams");
  const tab = id => editor.locator(`[data-team="${id}"]`);
  const tile = i => editor.locator(`[data-slot="${i}"]`);
  await open.click();
  await tab(2).click();
  await editor.locator("[data-action=name]").click();
  await editor.getByRole("textbox").fill("แนวหน้า");
  await editor.getByRole("button",{name:"บันทึกชื่อ"}).click();
  await expect(editor.locator("h3")).toHaveText("แนวหน้า");
  await expect(tab(1)).toHaveAttribute("data-active","");
  await editor.locator("[data-action=activate]").click();
  await expect(tab(2)).toHaveAttribute("data-active","");
  await tile(9).click();
  await page.locator("#towerList [data-place=healer]").click();
  await tab(2).click();
  await expect(editor.locator(".formation-slot")).toHaveCount(10);
  const box = await editor.locator(".formation-grid").boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
  await info.attach("saved-teams-" + info.project.name, {body: await page.screenshot(), contentType:"image/png"});
  await page.reload();
  await open.click();
  await expect(editor.locator("h3")).toHaveText("แนวหน้า");
  await expect(tile(3).locator(".module-art")).toBeVisible();
  await tile(3).click();
  await page.locator("#popupSellBtn").click();
  await expect(page.locator("#sellConfirmPopup .confirm-text")).toContainText("กล้องเล็ง");
  await page.locator("#sellConfirmOk").click();
  await expect(tile(3)).toHaveAttribute("aria-label", /ว่าง/);
  await expect(editor.locator(".team-summary")).toContainText("พร้อมจัดทีม 1");
});

test("two tabs share a single wallet and cannot reserve the last copy twice", async ({page,context}) => {
  await seed(page);
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.locator("#deployBtn")).toBeEnabled();
  const buy = (tab,id) => tab.evaluate(async team => (await import("/scr/systems/api.js")).api.unlockTeam(team),id);
  for (const id of [4,5]) await Promise.all([buy(page,id),buy(second,id)]);
  const place = (tab,team) => tab.evaluate(async id => (await import("/scr/systems/api.js")).api.placeTower("healer",0,{team:id}), team);
  const results = await Promise.allSettled([place(page,4),place(second,5)]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  await page.close();
  await second.close();
  const reopened = await context.newPage();
  await reopened.goto("/");
  await expect(reopened.locator("#deployBtn")).toBeEnabled();
  const row = await reopened.evaluate(key => JSON.parse(localStorage.getItem(key)),rowKey);
  expect(row.diamonds).toBe(0);
  expect(row.tower_inventory.healer).toBe(0);
  expect(row.saved_teams.teams.flatMap(t => t.towers || []).filter(t => t.type === "healer")).toHaveLength(1);
});

test("closing the browser preserves the saved campaign team", async ({ browserName, playwright, baseURL }, info) => {
  const profile = info.outputPath("profile");
  const launch = () => playwright[browserName].launchPersistentContext(profile, {
    ...info.project.use.launchOptions, baseURL, viewport:info.project.use.viewport,
  });
  let context = await launch();
  try {
    const page = await context.newPage();
    await seed(page);
    await page.evaluate(async () => {
      const { api } = await import("/scr/systems/api.js");
      await api.unlockTeam(4);
      await api.renameTeam(4, "ประจำฐาน");
      await api.placeTower("rapid", 4, {team:4});
      await api.equipModule(4, "utility", "optics", {team:4});
      await api.setTowerTarget(4, "targetMode", "bossFirst", {team:4});
      await api.activateTeam(4);
    });
    const read = page => page.evaluate(async () => {
      const { api } = await import("/scr/systems/api.js");
      const {savedTeams, placedTowers, diamonds, towerInventory, playerData} = await api.getState();
      return {savedTeams, placedTowers, diamonds, towerInventory, modules:playerData.modules};
    });
    const before = await read(page);
    await context.close();
    context = await launch();
    const reopened = await context.newPage();
    await reopened.goto("/");
    await expect(reopened.locator("#deployBtn")).toBeEnabled();
    expect(await read(reopened)).toEqual(before);
  } finally { await context.close(); }
});

test("shared inspector edits the reserve member, not the active member at the same slot", async ({page}) => {
  await seed(page);
  await page.evaluate(async () => {
    const { api } = await import("/scr/systems/api.js");
    await api.placeTower("rapid", 1, {team:2});
    await api.placeTower("healer", 2, {team:2});
  });
  const read = () => page.evaluate(async () => (await import("/scr/systems/api.js")).api.getState());
  const before = await read();
  await page.locator("#baseView [data-action=teams]").click();
  const editor = page.locator("#savedTeams"), inspect = page.locator("#towerInspectPopup");
  await editor.locator("[data-team='2']").click();
  await editor.locator("[data-slot='1']").click();
  await expect(inspect.locator(".tower-readings")).toBeVisible();
  await expect(inspect.locator("[data-mode=hpPercentLow]")).toHaveAttribute("aria-pressed","true");
  await inspect.locator("[data-mode=bossFirst]").click();
  await expect(inspect.locator("[data-mode=bossFirst]")).toHaveAttribute("aria-pressed","true");
  await inspect.locator("[data-priority=ground]").click();
  await expect(inspect.locator("[data-priority=ground]")).toHaveAttribute("aria-pressed","true");
  await inspect.locator("[data-loadout]").click();
  const modules = page.locator("#towerLoadout");
  await expect(modules.locator("[data-equip=optics] .module-art")).toBeVisible();
  await modules.locator("[data-equip=optics]").click();
  await expect(modules.locator("[data-equip=optics]")).toHaveAttribute("aria-pressed","true");
  await modules.locator("#closeTowerLoadout").click();
  await expect(inspect).toBeVisible();
  await expect(inspect.locator("[data-loadout]")).toContainText("1/2");
  await inspect.locator("#popupCloseBtn").click();
  await expect(editor.locator("[data-team='2']")).toHaveAttribute("aria-pressed","true");
  await expect(editor.locator("[data-slot='1']")).toHaveAttribute("aria-pressed","true");
  await editor.locator("[data-slot='2']").click();
  await expect(inspect.locator("[data-mode], [data-priority]")).toHaveCount(0);
  await inspect.locator("#popupCloseBtn").click();
  const after = await read();
  expect(after.placedTowers).toEqual(before.placedTowers);
  const parked = after.savedTeams.teams[1].towers.find(t=>t.slotIndex===1);
  expect(parked).toMatchObject({id:before.savedTeams.teams[1].towers[0].id, targetMode:"bossFirst", targetPriority:"ground", modules:{utility:"optics"}});
  expect(after.playerData.modules.stock.optics).toBe(0);
  await page.reload();
  await page.locator("#baseView [data-action=teams]").click();
  await editor.locator("[data-team='2']").click();
  await editor.locator("[data-slot='1']").click();
  await expect(inspect.locator("[data-mode=bossFirst]")).toHaveAttribute("aria-pressed","true");
  await expect(inspect.locator("[data-priority=ground]")).toHaveAttribute("aria-pressed","true");
});

test("stale reserve inspector cannot overwrite a newer member version", async ({page}) => {
  await seed(page);
  await page.evaluate(async () => (await import("/scr/systems/api.js")).api.placeTower("rapid",1,{team:2}));
  await page.locator("#baseView [data-action=teams]").click();
  const editor = page.locator("#savedTeams"), inspect = page.locator("#towerInspectPopup");
  await editor.locator("[data-team='2']").click();
  await editor.locator("[data-slot='1']").click();
  await page.evaluate(async () => (await import("/scr/systems/api.js")).api.setTowerTarget(1,"targetMode","nearest",{team:2}));
  await inspect.locator("[data-mode=bossFirst]").click();
  await expect(inspect.locator("[data-mode=nearest]")).toHaveAttribute("aria-pressed","true");
  const current = await page.evaluate(async () => (await import("/scr/systems/api.js")).api.getState());
  expect(current.savedTeams.teams[1].towers[0].targetMode).toBe("nearest");
});

test("active team uses the same module, targeting and swap dialogs", async ({page}) => {
  await seed(page);
  await page.evaluate(async () => (await import("/scr/systems/api.js")).api.placeTower("rapid",3,{team:1}));
  const editor = page.locator("#savedTeams"), inspect = page.locator("#towerInspectPopup");
  await page.locator("#baseView [data-action=teams]").click();
  await editor.locator("[data-slot='3']").click();
  await expect(inspect).toHaveAttribute("data-team","1");
  await inspect.locator("[data-mode=nearest]").click();
  await expect(inspect.locator("[data-mode=nearest]")).toHaveAttribute("aria-pressed","true");
  await inspect.locator("[data-loadout]").click();
  const modules = page.locator("#towerLoadout");
  await modules.locator("[data-equip=optics]").click();
  await expect(modules.locator("[data-equip=optics]")).toHaveAttribute("aria-pressed","true");
  await modules.locator("#closeTowerLoadout").click();
  await inspect.locator("[data-formation=swap]").click();
  const formation = page.locator("#towerFormation");
  await formation.locator("[data-destination='1']").click();
  await formation.locator(".choice-confirm").click();
  await expect(inspect.locator("#inspectTitle")).toContainText("ช่อง 2");
  await inspect.locator("#popupCloseBtn").click();
  await expect(editor.locator("[data-slot='1']")).toHaveAttribute("aria-pressed","true");
  const data = await page.evaluate(async () => (await import("/scr/systems/api.js")).api.getState());
  expect(data.placedTowers.find(t=>t.slotIndex===1)).toMatchObject({type:"rapid", targetMode:"nearest", modules:{utility:"optics"}});
  expect(data.placedTowers.find(t=>t.slotIndex===3).type).toBe("soldier");
  expect(data.savedTeams.teams[1].towers).toEqual([]);
});

test("saved formation rejects a destination changed while its picker is open", async ({page}) => {
  await seed(page);
  await page.evaluate(async () => (await import("/scr/systems/api.js")).api.placeTower("rapid",3,{team:2}));
  await page.locator("#baseView [data-action=teams]").click();
  const editor = page.locator("#savedTeams"), inspect = page.locator("#towerInspectPopup");
  await editor.locator("[data-team='2']").click();
  await editor.locator("[data-slot='3']").click();
  await inspect.locator("[data-formation=move]").click();
  const formation = page.locator("#towerFormation");
  await formation.locator("[data-destination='4']").click();
  await page.evaluate(async () => (await import("/scr/systems/api.js")).api.placeTower("healer",4,{team:2}));
  await formation.locator(".choice-confirm").click();
  await expect(formation).toHaveCount(0);
  const data = await page.evaluate(async () => (await import("/scr/systems/api.js")).api.getState());
  expect(data.savedTeams.teams[1].towers.find(t=>t.slotIndex===3).type).toBe("rapid");
  expect(data.savedTeams.teams[1].towers.find(t=>t.slotIndex===4).type).toBe("healer");
});

test("cancelled formation and module removal preserve roster ownership and restore focus", async ({page}) => {
  await seed(page);
  await page.evaluate(async () => {
    const { api } = await import("/scr/systems/api.js");
    await api.placeTower("rapid",3,{team:2});
    await api.equipModule(3,"utility","optics",{team:2});
  });
  const roster = page.locator("#savedTeams"), inspect = page.locator("#towerInspectPopup");
  const tile = roster.locator("[data-slot='3']");
  await page.locator("#baseView [data-action=teams]").click();
  await roster.locator("[data-team='2']").click();
  await tile.click();
  await inspect.locator("[data-formation=move]").click();
  const formation = page.locator("#towerFormation");
  await expect(formation).toHaveJSProperty("inert", false);
  await expect(inspect).toHaveJSProperty("inert", true);
  await formation.locator("[data-destination='4']").click();
  await formation.locator("#closeTowerFormation").click();
  await expect(inspect).toHaveJSProperty("inert", false);
  await inspect.locator("[data-loadout]").click();
  const loadout = page.locator("#towerLoadout");
  await loadout.locator("[data-remove=utility]").click();
  await expect(loadout.locator("[data-equip=optics]")).toHaveAttribute("aria-pressed","false");
  await loadout.locator("#closeTowerLoadout").click();
  await expect(inspect.locator("[data-loadout]")).toContainText("0/2");
  await inspect.locator("#popupCloseBtn").click();
  await expect(tile).toBeFocused();
  await expect(roster.locator("[data-slot='4']")).toHaveAttribute("aria-label", /ว่าง/);
  const data = await page.evaluate(async () => (await import("/scr/systems/api.js")).api.getState());
  expect(data.savedTeams.teams[1].towers).toHaveLength(1);
  expect(data.savedTeams.teams[1].towers[0]).toMatchObject({type:"rapid",slotIndex:3,modules:{}});
  expect(data.playerData.modules.stock.optics).toBe(1);
  expect(data.placedTowers).toHaveLength(1);
});
