// scr/core/state.js
// รวม state ทั้งหมดของเกมไว้ที่เดียว แทนตัวแปร global ที่กระจายอยู่ใน <script> ของ index.html เดิม
// เดิม: money, diamonds, wave, towers, zombies ฯลฯ ประกาศลอยๆ ทุกไฟล์แก้ตรงได้หมด
// ใหม่: import { state } from "./state.js" แล้วแก้ผ่าน object เดียว ลด bug จากชนกันของชื่อตัวแปร

import { getTowerLimit } from "../data/challenges.js";

// Campaign waves have no deadline. Only an explicitly timed challenge owns a clock.
// A fixed simulation step keeps combat/rebuilding cadence independent of render FPS and speed.
export const SIMULATION_STEP = 1 / 60;

// หมายเหตุ: ของเดิม money/diamonds เริ่มต้นที่ 9999999999999999999 (เกิน Number.MAX_SAFE_INTEGER
// ของ JS ทำให้เลขคลาดเคลื่อนได้ทันที) ซึ่งดูเหมือนค่าทดสอบที่ลืมเอาออก — ดู AUDIT.md ข้อ 2
// ปรับกลับเป็นค่าเริ่มต้นปกติตามที่ UI เดิมตั้งใจไว้ (100 เงิน / 0 เพชร)
function createField() {
  return {
    inBattle: false,
    battleLoading: false,
    planning: true,
    modalOpen: false,
    isGameOver: false,
    lastTime: 0,
    focusedZombie: null,
    uxRecommendedTower: null,

    money: 100,
    diamonds: 0,

    // ยอดเงิน/เพชร "ที่ยืนยันจริงจาก server" ล่าสุด — อัปเดตทุกครั้งที่ server ยืนยันเงินกลับมา
    // ไม่ว่าจะจากการฆ่าซอมบี้แต่ละตัว (/wave/kill), จบเวฟ, หรือ applyFullGameData เต็มรูปแบบ
    // ต่างจาก state.money/state.diamonds ตรงที่ตัวนี้จะ "ตามหลังนิดเดียว" ระหว่างรอ response จาก
    // /wave/kill กลับมา (เสี้ยววินาที) ใช้ confirmedMoney/confirmedDiamonds เวลาต้อง "เช็คว่าจ่ายได้ไหม"
    // (เช่นกาชา/อัปเกรดป้อม) กันเคสที่ state.money ขึ้นเร็วกว่าที่ server ยืนยันจริงชั่วขณะ
    confirmedMoney: 100,
    confirmedDiamonds: 0,

    towerInventory: {},
    totalPlayTime: 0,
    unrecordedPlayTime: 0,
    totalZombiesKilled: 0,

    wave: 1,
    waveStarting: false,
    waveCompleting: false,
    wavePrepping: false,
    // Session-only controls: reloading a save never starts a battle by itself.
    autoPlay: false,
    autoPlayRemaining: 0,
    currentWavePreview: [],
    wavePractice: false,
    spawnTimer: null,
    spawnQueue: [],
    spawnCursor: 0,
    spawnElapsed: 0,
    lastWaveRewards: null,
    lastWaveDefeat: null,

    // ROADMAP.md หัวข้อ 1 เฟซ 2 — เก็บ preview เวฟถัดไปที่ได้จาก /wave/complete (field `nextWavePreview`,
    // ทำไว้แล้วในเฟซ 1) ไว้แสดงตอน wavePrepping เป็น true เป็นแค่ข้อมูลชั่วคราวสำหรับ UI เท่านั้น
    // ไม่ต้อง sync/persist ที่ไหน (ได้ค่าใหม่ทุกครั้งที่จบเวฟอยู่แล้ว)
    nextWavePreview: [],
    challengeSession: null,
    waveBoss: null,
    waveTowerDeaths: 0,
    zombiesTotalThisWave: 0,
    zombiesPendingSpawn: 0,
    waveTimeLeft: null,
    waveElapsed: 0,
    waveOutcome: null,
    waveRunId: 0,
    simulationAccumulator: 0,
    combatProgress: null,
    battleStalled: false,
    settlementError: null,
    pendingSettlement: null,

    selectingTower: false,
    selectedTowerType: "normal",
    selectedTower: null,
    pendingSlot: null,
    sellConfirmMode: false,

    towers: [],
    zombies: [],
    bullets: [],
    zombieProjectiles: [],
    poisonPools: [],
    fireWalls: [],

    buildSlots: buildSlotLayout(),
    get towerLimit() { return getTowerLimit(this.challengeSession, this.buildSlots.length); },
    effects: { particles: [], rings: [], shake: 0, blood: [], stains: [], damage: [], zombieDeaths: [] },
  };
}

const campaignField = createField();
export let state = campaignField;

export function useChallengeField(active) {
  const modalOpen = state.modalOpen;
  state = active ? createField() : campaignField;
  state.modalOpen = modalOpen;
  state.lastTime = performance.now();
}

// ===== MAP / AREA CONFIG (ค่าคงที่ ขึ้นกับขนาด canvas) =====
export function makeMapConfig(canvas) {
  return {
    WANDER_MIN_X: 40,
    WANDER_MAX_X: canvas.width - 40,
    WANDER_MIN_Y: 320,
    WANDER_MAX_Y: canvas.height - 40,
  };
}

export function buildSlotLayout() {
  const slots = [];
  const startX = 60;
  const gapX = 70;
  const rowY = [640, 720];
  let index = 0;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 5; c++) {
      slots.push({ index, x: startX + c * gapX, y: rowY[r], occupied: false, towerRef: null });
      index++;
    }
  }
  return slots;
}
