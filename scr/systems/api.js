// Legacy play keeps the original save keys, migrations and cross-tab journal.
// Online transport is a separate adapter; it must never overwrite this save.
import { createGameService } from "./gameService.js";
import { campaignTransaction } from "./campaignTransaction.js";
import { online, isOnlineMode, localRuntimeAllowed, OnlineError } from "../services/onlineTransport.js";
import { onlineBattleCommand } from "../services/battleBridge.js";

export { getChallengeDefinition } from "./gameService.js";

const readyPages = new Map();
const pageLifecycle = {
  get supportsLocks() { return typeof window !== "undefined" && Boolean(globalThis.navigator?.locks); },
  async register(pageId) {
    if (!this.supportsLocks) return;
    if (!readyPages.has(pageId)) readyPages.set(pageId, new Promise(resolve => {
      navigator.locks.request("tvz-page-" + pageId, () => {
        resolve();
        return new Promise(release => window.addEventListener("pagehide", () => { readyPages.delete(pageId); release(); }, { once: true }));
      });
    }));
    await readyPages.get(pageId);
  },
  async ownerIsLive(owner) {
    if (!this.supportsLocks) return false;
    const { held } = await navigator.locks.query();
    return held.some(lock => lock.name === "tvz-page-" + owner);
  },
};

const local = createGameService({
  // Resolve lazily so test hosts and embedders may install storage after imports.
  storage: {
    getItem: key => globalThis.localStorage.getItem(key),
    setItem: (key, value) => globalThis.localStorage.setItem(key, value),
    removeItem: key => globalThis.localStorage.removeItem(key),
  },
  transaction: campaignTransaction,
  pageLifecycle,
});
export const api = Object.fromEntries(Object.entries(local.api).map(([name, action]) => [name, (...args) =>
  isOnlineMode() ? (onlineBattleCommand(name, args) ?? online.invoke(name, args))
    : localRuntimeAllowed() ? action(...args)
      : Promise.reject(new OnlineError("เกมนี้ต้องเชื่อมต่อบัญชีออนไลน์", "ONLINE_REQUIRED"))
]));
export const committedMirror = () => isOnlineMode() || !localRuntimeAllowed() ? null : local.committedMirror();
