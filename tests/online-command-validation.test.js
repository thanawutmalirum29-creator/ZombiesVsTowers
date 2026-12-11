import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineEnv } from './helpers/online-env.mjs';

const readState = (env, playerId) => env.db.prepare('SELECT revision,state_json FROM player_state WHERE player_id=?').bind(playerId).first();
const ok = result => assert.equal(result.status, 200, result.text);

test('online command schemas preserve the stored aggregate against hostile scalar and context types', { timeout: 60000 }, async t => {
  const env = await createOnlineEnv();
  t.after(() => env.close());

  await t.test('arrays, objects and null cannot become tower, module, cosmetic or name identifiers', async () => {
    const { client, id } = await env.seedAccount({ mutate(state) { state.campaign.modules.stock.payload = 1; } });
    const original = await readState(env, id);
    for (const [command, args] of [
      ['placeTower', [['normal'], 0]], ['placeTower', [{ type: 'normal' }, 0]], ['placeTower', [null, 0]],
      ['equipModule', [0, 'attack', ['payload']]], ['equipModule', [0, ['attack'], 'payload']],
      ['craftModule', [['payload']]], ['salvageModule', [{ id: 'payload' }]],
      ['craftTower', [['normal']]], ['researchTower', [['normal']]], ['evolve', [['normal']]],
      ['equipTowerSkin', ['normal', ['default']]], ['equipMapTheme', [{ theme: 'default' }]],
      ['equipZombieSkin', ['normal_ground_melee', ['default']]],
      ['renamePlayer', [{ name: 'owner' }]], ['renameTeam', [1, ['team']]],
      ['claimAchievement', [['first_kill']]], ['claimDailyQuest', [{ id: 'craft' }]],
    ]) {
      const result = await client.command(command, args);
      assert.equal(result.status, 400, command + ': ' + result.text);
      assert.deepEqual(await readState(env, id), original, command);
    }
    assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE player_id=?').bind(id).first()).n, 0);
  });

  await t.test('numeric arguments and known context positions reject coercion, invalid bounds and client fields', async () => {
    const { client, id } = await env.seedAccount();
    const original = await readState(env, id);
    for (const [command, args] of [
      ['placeTower', ['normal', '0']], ['placeTower', ['normal', true]], ['placeTower', ['normal', 10]],
      ['unlockTeam', ['4']], ['unlockTeam', [0]], ['activateTeam', [2, []]], ['activateTeam', [2, -1]],
      ['claimBossModule', ['10', 'payload']], ['upgradeTower', [-1]], ['moveTower', [0, 0.5]],
      ['evolve', ['normal', '0']], ['setTowerTarget', [0, 'targetMode', ['nearest']]],
      ['setTowerTarget', [0, 'targetPriority', 'nearest']],
      ['placeTower', ['normal', 0, []]],
      ['placeTower', ['normal', 0, { team: 1, generation: 0, health: 999 }]],
      ['placeTower', ['normal', 0, { team: 1, generation: 0, expected: ['tower-id'] }]],
      ['placeTower', ['normal', 0, { team: '1', generation: 0 }]],
      ['placeTower', ['normal', 0, { team: 1, generation: '0' }]],
      ['placeTower', ['normal', 0, { team: 1, generation: 0, memberVersion: {} }]],
      ['moveTower', [0, 1, { team: 1, generation: 0, destinationExpected: {} }]],
      ['moveTower', [0, 1, { team: 1, generation: 0, destinationMemberVersion: [] }]],
    ]) {
      const result = await client.command(command, args);
      assert.equal(result.status, 400, command + ': ' + result.text);
      assert.deepEqual(await readState(env, id), original, command);
    }
  });

  await t.test('legitimate UI contexts, target settings, nullable unequip and optional arguments remain valid', async () => {
    const { client, id } = await env.seedAccount({ mutate(state) { state.campaign.modules.stock.payload = 1; } });
    ok(await client.command('placeTower', ['normal', 0, { team: 1, generation: 0, expected: null }]));
    let tower = JSON.parse((await readState(env, id)).state_json).campaign.placed_towers[0];
    const context = () => ({ team: 1, generation: 0, expected: tower.id, memberVersion: JSON.stringify(tower) });
    ok(await client.command('equipModule', [0, 'attack', 'payload', context()]));
    tower = JSON.parse((await readState(env, id)).state_json).campaign.placed_towers[0];
    ok(await client.command('setTowerTarget', [0, 'targetMode', 'bossFirst', context()]));
    ok(await client.command('setTowerTarget', [0, 'targetPriority', 'air', null]));
    ok(await client.command('equipModule', [0, 'attack', null]));
    tower = JSON.parse((await readState(env, id)).state_json).campaign.placed_towers[0];
    ok(await client.command('moveTower', [0, 2, { ...context(), destinationExpected: null }]));
    ok(await client.command('activateTeam', [2, null, null]));
    ok(await client.command('activateTeam', [1, 1, {}]));
    const row = JSON.parse((await readState(env, id)).state_json).campaign;
    assert.equal(row.placed_towers[0].slotIndex, 2);
    assert.equal(row.placed_towers[0].targetMode, 'bossFirst');
    assert.equal(row.placed_towers[0].targetPriority, 'air');
    assert.equal(row.modules.stock.payload, 1);
  });

  await t.test('explicit nullable evolve slot retains inventory evolution behavior', async () => {
    const { client, id } = await env.seedAccount({ mutate(state) { state.campaign.tower_inventory.normal = 10; } });
    ok(await client.command('evolve', ['normal', null, null]));
    const row = JSON.parse((await readState(env, id)).state_json).campaign;
    assert.equal(row.tower_inventory.normal_evo1, 1);
  });

  await t.test('post-command validation refuses malformed trusted tower or module fields before committing', async () => {
    for (const corrupt of [
      tower => { tower.type = ['normal']; }, tower => { tower.level = '1'; },
      tower => { tower.modules = { attack: ['payload'] }; }, tower => { tower.modules = { utility: 'payload' }; },
    ]) {
      const { client, id } = await env.seedAccount({ mutate(state) {
        const tower = { id: 'fixture-tower-id', type: 'normal', slotIndex: 0, level: 1, totalInvest: 0 };
        corrupt(tower); state.campaign.placed_towers.push(tower); state.campaign.tower_inventory.normal--;
      } });
      const before = await readState(env, id);
      const result = await client.command('renameTeam', [1, 'ตรวจสถานะ']);
      assert.equal(result.status, 409, result.text);
      assert.equal(result.json.error.code, 'INVALID_SERVER_STATE', result.text);
      assert.deepEqual(await readState(env, id), before);
    }
  });
});
