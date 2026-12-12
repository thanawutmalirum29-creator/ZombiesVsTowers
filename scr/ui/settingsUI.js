// scr/ui/settingsUI.js
import { dialogHeader } from "./dialogs.js";
import { playerData, savePlayerData } from "../systems/playerData.js";
import { resetMechanicTipFlags } from "./mechanicTipUI.js";
import { syncVolumes, unlockAudio, stopMusic, playSFX } from "../systems/soundSystem.js";
import { mountBannerPlacement } from "./bannerAdsUI.js";

export function createSettingsPage() {
  if (document.getElementById("settingsPage")) return;

  const overlay = document.createElement("div");
  overlay.id = "settingsPage";
  overlay.className = "overlay";
  overlay.innerHTML = `
    <div class="panel settings-screen-v2 menu-panel">
      ${dialogHeader("ตั้งค่า", "closeSettingsBtn")}
      <section class="settings-section">
        <h3>เสียงระหว่างเล่น</h3>
        <label class="setting-toggle"><span><b>เอฟเฟกต์</b><small>เสียงยิง ปุ่ม และเหตุการณ์</small></span><input type="checkbox" id="settingSound"></label>
        <label class="setting-toggle"><span><b>เพลงประกอบ</b><small>เพลงพื้นหลังระหว่างเล่น</small></span><input type="checkbox" id="settingMusic"></label>
      </section>
      <section class="settings-section">
        <h3>ระดับเสียง</h3>
        <label class="setting-range"><span>เสียงรวม</span><input type="range" id="settingMasterVolume" min="0" max="1" step="0.01"></label>
        <label class="setting-range"><span>เอฟเฟกต์</span><input type="range" id="settingSfxVolume" min="0" max="1" step="0.01"></label>
        <label class="setting-range"><span>เพลง</span><input type="range" id="settingMusicVolume" min="0" max="1" step="0.01"></label>
      </section>

      <button class="settings-action" id="replayTutorialBtn"><i class="ico i-book"></i><b>ดูบทเรียนอีกครั้ง</b><i class="ico i-arrow"></i></button>
    </div>
  `;
  document.body.appendChild(overlay);

  document.getElementById("closeSettingsBtn").onclick = closeSettings;
  document.getElementById("replayTutorialBtn").onclick = () => {
    resetMechanicTipFlags();
    document.getElementById("helpOverlay").style.display = "flex";
    void mountBannerPlacement(document.querySelector("#helpOverlay .help-panel"), "banner_guide");
  };
  document.getElementById("settingSound").onchange = e => {
    playerData.settings.sound = e.target.checked;
    savePlayerData(); syncVolumes();
    if (e.target.checked) void unlockAudio().then(ready => { if (ready) playSFX("button"); });
  };
  document.getElementById("settingMusic").onchange = e => {
    playerData.settings.music = e.target.checked;
    savePlayerData(); syncVolumes();
    if (e.target.checked) void unlockAudio();
    else stopMusic();
    playSFX("button");
  };
  for (const [id, key] of [["settingMasterVolume","masterVolume"],["settingSfxVolume","sfxVolume"],["settingMusicVolume","musicVolume"]]) {
    document.getElementById(id).oninput = e => {
      playerData.settings[key] = Number(e.target.value);
      savePlayerData(); syncVolumes();
      void unlockAudio();
    };
  }
}

// เดิมมีฟังก์ชันชื่อนี้ถูกประกาศซ้ำ 2 รอบในไฟล์เดียวกัน (ตัวหลังทับตัวแรกเงียบๆ) — AUDIT.md
// เวอร์ชันนี้มีแค่ชุดเดียว ชัดเจน แก้ไขที่เดียวจบ
export function openSettings() {
  createSettingsPage();
  document.getElementById("settingSound").checked = playerData.settings.sound;
  document.getElementById("settingMusic").checked = playerData.settings.music !== false;
  document.getElementById("settingMasterVolume").value = playerData.settings.masterVolume ?? 0.8;
  document.getElementById("settingSfxVolume").value = playerData.settings.sfxVolume ?? 0.65;
  document.getElementById("settingMusicVolume").value = playerData.settings.musicVolume ?? 0.22;
  document.getElementById("settingsPage").style.display = "block";
}

export function closeSettings() {
  const el = document.getElementById("settingsPage");
  if (el) el.style.display = "none";
}

export function applySettingsFromPlayerData() {
  const el = document.getElementById("settingSound");
  if (el) el.checked = playerData.settings.sound;
  const music = document.getElementById("settingMusic");
  if (music) music.checked = playerData.settings.music !== false;
  for (const [id, key, fallback] of [["settingMasterVolume","masterVolume",0.8],["settingSfxVolume","sfxVolume",0.65],["settingMusicVolume","musicVolume",0.22]]) {
    const range = document.getElementById(id); if (range) range.value = playerData.settings[key] ?? fallback;
  }
}
