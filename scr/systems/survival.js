// Survival rules have no rendering or global-field dependency. Healing is queued
// until every tower has updated so a revived healer cannot act in the same step.
export const SURVIVAL_RULES = Object.freeze({
  destructionSeconds: 0.6,
  naturalRebuildProgressPerSecond: 0.1,
  assistBase: 0.04,
  assistPerLevel: 0.02,
  assistMax: 0.12,
  assistBudget: 0.5,
  criticalHp: 0.6,
  sharedTargets: 2,
});

let queuedHealers = [];

export function isOperational(tower) {
  return !!tower && tower.hp > 0 && !tower.destroying && !tower.dead &&
    !tower.waitingRespawn && tower.respawnProgress >= 1;
}

export function countOperationalTowers(towers) {
  return towers.reduce((count, tower) => count + Number(isOperational(tower)), 0);
}

// Empty deployments stay in planning; the wave-start guard rejects them.
export function allTowersDown(towers) {
  return towers.length > 0 && !towers.some(isOperational);
}

// Pass the entity's destruction callback rather than importing Tower here.
// Every damage phase uses this before another tower update or healer pulse.
export function normalizeLethalTowers(towers, destroy) {
  let destroyed = 0;
  for (const tower of towers) {
    if (tower.hp <= 0 && !tower.destroying && !tower.dead) {
      destroy(tower);
      destroyed++;
    }
  }
  return destroyed;
}

export function resetRebuildAssist(tower) {
  tower.rebuildAssistUsed = 0;
}

export function remainingRebuildAssist(tower) {
  const used = Math.max(0, tower.rebuildAssistUsed || 0);
  return Math.max(0, SURVIVAL_RULES.assistBudget - used);
}

export function rebuildPulseForLevel(level) {
  return Math.min(SURVIVAL_RULES.assistMax,
    SURVIVAL_RULES.assistBase + Math.max(0, level - 1) * SURVIVAL_RULES.assistPerLevel);
}

export function clearHealerPulses() {
  queuedHealers = [];
}

export function queueHealerPulse(healer) {
  if (isOperational(healer)) queuedHealers.push(healer);
}

function isRebuilding(tower) {
  return tower.dead && !tower.destroying && !tower.waitingRespawn &&
    tower.respawnProgress >= 0 && tower.respawnProgress < 1;
}

/**
 * Drain one Tower phase's pulses. A healer has two shared actions, not two HP
 * heals plus two rebuild assists. All healers share a fallen tower's lifetime
 * assistance budget, so staggered pulses cannot bypass the 50-point limit.
 * Returned effects let the caller add visuals without changing combat rules.
 */
export function flushHealerPulses(towers, { onEffect } = {}) {
  const pulses = queuedHealers;
  clearHealerPulses();
  const effects = [];
  if (allTowersDown(towers)) return effects;
  const deployed = new Set(towers);

  for (const healer of new Set(pulses)) {
    if (!deployed.has(healer) || !isOperational(healer)) continue;
    const nearby = towers.filter(t => t !== healer &&
      Math.hypot(t.x - healer.x, t.y - healer.y) <= healer.range);
    const living = nearby.filter(t => isOperational(t) && t.hp < t.maxHp)
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
    const critical = living.filter(t => t.hp / t.maxHp < SURVIVAL_RULES.criticalHp);
    const criticalSet = new Set(critical);
    const rebuilding = nearby.filter(isRebuilding)
      .sort((a, b) => b.respawnProgress - a.respawnProgress);
    const candidates = [
      ...critical,
      ...rebuilding.filter(t => !t.isHealer),
      ...living.filter(t => !criticalSet.has(t)),
      ...rebuilding.filter(t => t.isHealer),
    ];
    const targetLimit = Math.min(SURVIVAL_RULES.sharedTargets, healer.healCount);
    let actions = 0;

    for (const target of candidates) {
      if (actions >= targetLimit) break;
      let kind, amount;
      if (isOperational(target)) {
        amount = Math.min(target.maxHp - target.hp, target.maxHp * healer.healPercent);
        if (!(amount > 0)) continue;
        target.hp += amount;
        kind = "heal";
      } else if (isRebuilding(target)) {
        amount = Math.min(1 - target.respawnProgress,
          rebuildPulseForLevel(healer.level), remainingRebuildAssist(target));
        if (!(amount > 1e-12)) continue;
        target.rebuildAssistUsed = Math.min(SURVIVAL_RULES.assistBudget,
          (target.rebuildAssistUsed || 0) + amount);
        target.respawnProgress = Math.min(1, target.respawnProgress + amount);
        target.spawnAnim = target.respawnProgress;
        target.hp = target.maxHp * target.respawnProgress;
        if (target.respawnProgress >= 1 - 1e-12) {
          target.respawnProgress = 1;
          target.spawnAnim = 1;
          target.hp = target.maxHp;
          target.dead = false;
          target.waitingRespawn = false;
        }
        kind = "rebuild";
      } else {
        continue;
      }
      actions++;
      const effect = { healer, target, kind, amount };
      effects.push(effect);
      onEffect?.(effect);
    }
  }
  return effects;
}
