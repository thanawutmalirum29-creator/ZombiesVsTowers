// Small optional seam. Legacy imports neither the replay bundle nor networking.
let driver = null;
export function registerBattleDriver(value) { driver = value; }
export function onlineBattleActive() { return Boolean(driver?.active); }
export function advanceOnlineBattle(seconds) { return driver?.advance(seconds) || 0; }
export function onlineBattleCommand(name, args) { return driver?.active && name === 'setTowerTarget' ? driver.target(...args) : undefined; }
export function retryOnlineBattle() { return driver?.blocked ? driver.retry() : undefined; }
