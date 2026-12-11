import { online, registerBattleTransport, registerOnlineSynchronizer, OnlineError, isOnlineMode } from './onlineTransport.js';
import { OnlineBattleClient, isCurrentBattleVersion, createBattleVersionError } from './onlineBattleClient.js';
import { registerBattleDriver } from './battleBridge.js';
import { state } from '../core/state.js';
import { Tower } from '../entities/Tower.js';
import { Zombie } from '../entities/Zombie.js';
import { Bullet, LightningBullet } from '../entities/Bullet.js';
import { ZombieBullet, ZombieLightning } from '../entities/ZombieProjectiles.js';
import { getBattleSpeed } from '../systems/playerData.js';
import { failWave, completeWaveOnServer, spawnWave } from '../systems/waveController.js';
import { showToast } from '../ui/toast.js';
import { updateUI } from '../ui/hud.js';
import { spawnDamage } from '../systems/damageSystem.js';
import { spawnBlood } from '../systems/bloodSystem.js';
import { playSFX } from '../systems/soundSystem.js';
import { spawnRing, spawnImpact, addScreenShake, spawnDeathBurst } from '../systems/vfxSystem.js';
import { addZombieDeath, advanceZombieDeaths } from '../render/zombieDeaths.js';
import { openMenuDialog, confirmGameAction } from '../ui/dialogs.js';

const prototypes = { Tower, Zombie, Bullet, LightningBullet, ZombieBullet, ZombieLightning };
let client, accumulator = 0, terminalPending = false;
let copies = new WeakMap();
// Rendering receives copies using the existing production draw prototypes.
// Visual RNG and UI edits never touch the isolated simulation graph.
function renderCopy(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object') return typeof value === 'function' ? undefined : value;
  let copy = copies.get(value);
  if (!copy) {
    const type = value.constructor?.name;
    copy = Array.isArray(value) ? [] : Object.hasOwn(prototypes, type) ? Object.create(prototypes[type].prototype) : {};
    copies.set(value, copy);
  }
  if (seen.has(value)) return copy; seen.add(value);
  if (Array.isArray(copy)) copy.length = value.length;
  for (const key of Object.keys(copy)) if (!Object.hasOwn(value, key)) delete copy[key];
  for (const [key, item] of Object.entries(value)) if (typeof item !== 'function') copy[key] = renderCopy(item, seen);
  return copy;
}
function syncView() {
  if (!client?.kernel) return;
  const view = client.kernel.view(), summary = client.kernel.summary();
  const copied = renderCopy(view);
  for (const key of ['towers', 'zombies', 'bullets', 'zombieProjectiles', 'poisonPools', 'fireWalls', 'buildSlots',
    'focusedZombie', 'waveElapsed', 'waveTowerDeaths', 'zombiesTotalThisWave', 'zombiesPendingSpawn', 'waveBoss']) state[key] = copied[key];
  state.totalPlayTime = (client.battle.setup.startedPlayTime || 0) + summary.elapsedSeconds;
  state.waveTimeLeft = client.battle.setup.challengeSession?.timeLimitSeconds == null ? null
    : Math.max(0, client.battle.setup.challengeSession.timeLimitSeconds - summary.elapsedSeconds);
}
function identity(z) { return z ? z.groupIndex + ':' + z.rewardOrdinal : null; }
function present(dt) {
  advanceZombieDeaths(state.effects.zombieDeaths, dt);
  const handlers = { damage: spawnDamage, blood: spawnBlood, sound: playSFX, ring: spawnRing, impact: spawnImpact, shake: addScreenShake, burst: spawnDeathBurst };
  for (const event of client.kernel.drainPresentation()) {
    if (event.name === 'death') {
      const death = event.args[0];
      addZombieDeath(state.effects.zombieDeaths, { x: death.x, y: death.y, moveType: death.air ? 'air' : 'ground', attackAnimation: { facing: death.facing } }, death.type, death.skin);
    } else handlers[event.name]?.(...event.args);
  }
}
function terminal() {
  if (!client?.kernel || terminalPending || client.blocked) return;
  const result = client.battle.status === 'completed' ? client.battle.summary : client.kernel.summary();
  if (result.outcome === 'ongoing') return;
  terminalPending = true;
  const pending = result.outcome === 'clear' ? completeWaveOnServer() : failWave(undefined, { reason: result.outcome });
  Promise.resolve(pending).finally(() => { terminalPending = false; });
}
function recoveryDialog(error) {
  if (!client.battle) return;
  const menu = openMenuDialog('onlineBattleRecovery', 'กู้คืนการต่อสู้', 'battle-recovery-panel');
  if (!menu) return;
  const description = document.createElement('p'); description.textContent = error.message;
  const note = document.createElement('p'); note.textContent = 'การกู้คืนใช้จุดที่เซิร์ฟเวอร์ยืนยันล่าสุด ผลและรางวัลที่ยืนยันแล้วจะยังอยู่';
  const buttons = document.createElement('div'); buttons.className = 'button-group';
  const resume = document.createElement('button'); resume.type = 'button'; resume.textContent = 'กู้คืนรอบล่าสุด';
  const leave = document.createElement('button'); leave.type = 'button'; leave.textContent = 'ถอนกำลังจากรอบนี้';
  const explain = failure => {
    description.textContent = failure.message;
    const incompatible = ['BATTLE_RULESET_CHANGED', 'BATTLE_VERSION_MISMATCH', 'BATTLE_KERNEL_VERSION_MISMATCH'].includes(failure.code);
    const unavailable = failure.code === 'BATTLE_VERIFICATION_UNAVAILABLE';
    resume.hidden = incompatible || unavailable;
    note.textContent = incompatible
      ? 'รอบนี้ใช้กติกาคนละเวอร์ชัน จึงจำลองต่อไม่ได้ ถอนกำลังเพื่อเก็บผลที่ยืนยันแล้วและกลับไปจัดทีม โดยไม่เปลี่ยนเซฟในเครื่อง'
      : unavailable ? 'การต่อสู้ออนไลน์ยังปิดอยู่ ถอนกำลังเพื่อเก็บผลที่ยืนยันแล้วและกลับไปจัดทีม โดยไม่เปลี่ยนเซฟในเครื่อง'
      : 'การกู้คืนใช้จุดที่เซิร์ฟเวอร์ยืนยันล่าสุด ผลและรางวัลที่ยืนยันแล้วจะยังอยู่';
  };
  explain(error);
  const busy = value => { resume.disabled = leave.disabled = value; };
  resume.onclick = async () => {
    busy(true);
    try {
      await client.retry(); state.settlementError = null; menu.close();
      if (state.planning) await spawnWave(); else { syncView(); terminal(); updateUI(); }
    } catch (failure) { explain(failure); }
    finally { busy(false); }
  };
  leave.onclick = async () => {
    const confirmed = await confirmGameAction({ title: 'ถอนกำลังจากรอบออนไลน์',
      description: 'เก็บผลที่เซิร์ฟเวอร์ยืนยันแล้วและจบรอบนี้ ช่วงจำลองที่ยังไม่ยืนยันจะไม่ถูกนับ', confirmLabel: 'ถอนกำลัง' });
    if (!confirmed) return;
    busy(true);
    try {
      await client.abandon(); state.waveOutcome = 'active'; state.planning = false; state.isGameOver = false;
      menu.close(); await failWave(undefined, { reason: 'retreated' }); updateUI();
    }
    catch (failure) { explain(failure); }
    finally { busy(false); }
  };
  buttons.append(resume, leave); menu.body.append(description, note, buttons);
}
export function installOnlineBattleRuntime() {
  if (client) return;
  client = new OnlineBattleClient(online, { onError: error => {
    state.settlementError = error.message; showToast(error.message); recoveryDialog(error); updateUI();
  }, onSnapshot: () => { copies = new WeakMap(); accumulator = 0; state.settlementError = null; } });
  const driver = {
    get active() { return isOnlineMode() && client.active; },
    get blocked() { return client.blocked; },
    advance(seconds) {
      if (!client.active || client.blocked || client.inFlight || !Number.isFinite(seconds) || seconds <= 0) return 0;
      try {
        const view = client.kernel.view(), summary = client.kernel.summary();
        if (identity(state.focusedZombie) !== identity(view.focusedZombie)) {
          client.queue(state.focusedZombie ? { kind: 'focus', group: state.focusedZombie.groupIndex, ordinal: state.focusedZombie.rewardOrdinal }
            : { kind: 'clear_focus' });
        }
        if (summary.speed !== getBattleSpeed()) client.queue({ kind: 'speed', speed: getBattleSpeed() });
        accumulator += Math.min(seconds, .1) * getBattleSpeed();
        let advanced = 0;
        while (accumulator + 1e-9 >= 1 / 60 && advanced < 12 && !client.inFlight) {
          accumulator = Math.max(0, accumulator - 1 / 60); const result = client.step(); advanced++;
          if (result?.outcome !== 'ongoing') break;
        }
        syncView(); present(advanced / 60); terminal(); return advanced / 60;
      } catch (error) { client.blocked = true; state.settlementError = error.message; showToast(error.message); return 0; }
    },
    target(slot, setting, value) {
      const tower = client.kernel.view().towers.find(t => t.slot.index === slot);
      if (!tower || !['targetMode', 'targetPriority'].includes(setting)) return Promise.reject(new OnlineError('ไม่พบป้อมนี้', 'INVALID_BATTLE_TARGET'));
      try {
        const pending = client.commands.findLast(command => command.kind === 'target' && command.slot === slot);
        client.queue({ kind: 'target', slot, mode: setting === 'targetMode' ? value : pending?.mode || tower.targetMode,
          priority: setting === 'targetPriority' ? value : pending?.priority || tower.targetPriority });
        return Promise.resolve({ state: online.state });
      } catch (error) { return Promise.reject(error); }
    },
    async retry() { await client.retry(); state.settlementError = null; syncView(); terminal(); updateUI(); },
  };
  registerBattleDriver(driver);
  registerBattleTransport(async ({ command, args }) => {
    if (['getLeaderboard', 'getMyRank', 'getChallengeLeaderboard', 'getMyChallengeLeaderboard'].includes(command)) {
      if (!online.config?.features?.leaderboard) throw new OnlineError('อันดับออนไลน์ยังไม่เปิด', 'LEADERBOARD_DISABLED');
      const requestedLevel = command === 'getChallengeLeaderboard' ? args[2] : args[1];
      const challengeLevel = requestedLevel ?? Math.max(1, online.state?.playerData?.challengeProgress?.[args[0]] || 1);
      const category = command.includes('Challenge') ? 'challenge:' + args[0] + ':' + challengeLevel : 'campaign';
      const data = await online.request('/api/leaderboard?category=' + encodeURIComponent(category));
      return command === 'getMyRank' ? data.me : command === 'getMyChallengeLeaderboard'
        ? { challengeId: args[0], rank: data.myRank, best: data.me }
        : { leaderboard: data.leaderboard, challengeId: args[0] };
    }
    if (command === 'startWave') {
      if (!online.config?.features?.battles) {
        const unavailable = new OnlineError('การต่อสู้ออนไลน์ยังไม่เปิดระหว่างการตรวจสอบ', 'BATTLE_VERIFICATION_UNAVAILABLE', 503);
        // A fresh client must still be able to abandon a server-owned old
        // round while launch is closed. This is one read-only lookup, never a
        // start/resume/checkpoint request or an automatic Legacy fallback.
        const current = await online.request('/api/battles/active');
        if (current.battle) {
          client.battle = current.battle;
          const failure = isCurrentBattleVersion(current.battle) ? unavailable : createBattleVersionError();
          recoveryDialog(failure); throw failure;
        }
        throw unavailable;
      }
      await globalThis.zvtContent?.ensureOnlineReady?.();
      let data;
      try { data = await client.start(args[0]); }
      catch (error) { recoveryDialog(error); throw error; }
      const setup = data.battle.setup;
      return { state: data.state, wave: setup.wave, encounterId: setup.encounterId, enemies: setup.enemies, challengeSession: setup.challengeSession };
    }
    if (command === 'completeWave') return client.settle();
    if (command === 'failWave') return client.settle({ retreat: true });
    if (command === 'startChallenge' || command === 'exitChallenge') {
      const data = await client.mutation(command === 'startChallenge' ? 'challenge-start' : 'challenge-exit',
        command === 'startChallenge' ? { challengeId: args[0] } : {});
      return { ...data.result, state: data.state };
    }
    throw new OnlineError('ไม่รองรับคำสั่งออนไลน์นี้', 'UNSUPPORTED_BATTLE_COMMAND');
  });
  globalThis.addEventListener?.('zvt:content-network-blocked', () => {
    if (client.active) { client.blocked = true; state.settlementError = 'การเชื่อมต่อหยุด กรุณากู้คืนสถานะจากเซิร์ฟเวอร์'; }
  });
  registerOnlineSynchronizer(async ({ transport }) => {
    if (transport !== online || !client.battle || (!client.active && !client.blocked)) return;
    await client.retry(); state.settlementError = null; syncView(); terminal(); updateUI();
  });
  // Recovery is explicit: the existing retry control reloads server state and
  // the latest verified checkpoint before simulation resumes.
}
