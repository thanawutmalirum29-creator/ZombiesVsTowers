import { installBackupTools } from "/assets/backup-tools.js";

const $ = id => document.getElementById(id);
const number = value => typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("th-TH") : "ไม่มีข้อมูลจริง";
const time = value => typeof value === "number" && Number.isFinite(value)
  ? new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(value) + " น. (ไทย)"
  : "ยังไม่มีเวลาอัปเดต";
const PLACEMENTS = {
  daily_reward_bonus: "โบนัสรายวัน", wave_reward_bonus: "โบนัสหลังเวฟ",
  shop_free_reward: "รางวัลสมัครใจในร้านค้า", return_to_base: "กลับฐาน · Interstitial",
};
let session, config, snapshot, activePlayer, nextCursor = null, pageCursor = "", cursorHistory = [], query = "";
let pendingConfirmation = null, refreshBusy = false, searchVersion = 0, detailVersion = 0;

function notice(message, kind = "") {
  $("notice").textContent = message;
  $("notice").className = "notice" + (kind ? " " + kind : "");
}
function showError(error) {
  const expired = ["AUTH_REQUIRED", "SESSION_EXPIRED", "ADMIN_REQUIRED", "ACCOUNT_CHANGED"].includes(error.code);
  notice(error.message || "ติดต่อเซิร์ฟเวอร์ไม่ได้ กรุณาอัปเดตข้อมูลอีกครั้ง", "error");
  if (expired) { $("dashboard").hidden = true; clearConfirmation(false); }
}
async function request(path, { method = "GET", body, blob = false } = {}) {
  const headers = { Accept: blob ? "text/csv" : "application/json" };
  if (session?.player?.id) headers["X-Player-ID"] = session.player.id;
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = session?.csrfToken || "";
  }
  let response;
  try {
    response = await fetch(path, { method, credentials: "same-origin", cache: "no-store", headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  } catch { throw Error("เครือข่ายขัดข้อง ยังไม่ทราบผลรายการ กรุณาอัปเดตข้อมูลก่อนลองใหม่"); }
  if (!response.ok) {
    let data;
    try { data = await response.json(); } catch { data = {}; }
    const error = Error(data.error?.message || "บริการไม่พร้อม (HTTP " + response.status + ")");
    error.code = data.error?.code;
    throw error;
  }
  return blob ? response.blob() : response.json();
}
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}
function details(target, entries) {
  const fragment = document.createDocumentFragment();
  for (const [label, value] of entries) {
    const dl = element("dl");
    dl.append(element("dt", label), element("dd", value));
    fragment.append(dl);
  }
  $(target).replaceChildren(fragment);
}
function table(target, headings, rows, emptyText = "ยังไม่มีรายการ") {
  if (!rows.length) { $(target).replaceChildren(element("p", emptyText, "muted")); return; }
  const node = element("table"), head = element("thead"), headRow = element("tr"), body = element("tbody");
  for (const label of headings) { const cell = element("th", label); cell.scope = "col"; headRow.append(cell); }
  head.append(headRow);
  for (const values of rows) {
    const row = element("tr");
    for (const value of values) row.append(element("td", value));
    body.append(row);
  }
  node.append(head, body);
  $(target).replaceChildren(node);
}
function renderOverview(data) {
  snapshot = data;
  $("version").textContent = "เวอร์ชัน " + (data.version || "ไม่มีข้อมูล");
  $("updated-at").textContent = "ข้อมูลจาก server: " + time(data.asOf) + " · อัปเดตด้วยปุ่มเท่านั้น";
  const cards = [["ผู้เล่นวันนี้ · DAU", data.activity?.dau], ["7 วัน · WAU", data.activity?.wau],
    ["30 วัน · MAU", data.activity?.mau], ["ผู้สมัครใหม่วันนี้", data.newPlayers], ["ผู้เล่นกลับมาวันนี้", data.returningPlayers]];
  $("activity-grid").replaceChildren(...cards.map(([label, value]) => {
    const card = element("div", undefined, "metric"); card.append(element("p", label), element("strong", number(value))); return card;
  }));
  table("retention", ["ช่วง", "กลุ่มผู้สมัคร", "กลับมา / ทั้งหมด", "อัตรา"], (data.retention || []).map(row => [
    "D" + row.day, row.cohortDay, number(row.returned) + " / " + number(row.cohort),
    typeof row.rate === "number" ? (row.rate * 100).toFixed(1) + "%" : "ยังไม่มี cohort",
  ]));
  details("economy", [["คำสั่งที่บันทึก", number(data.economy?.commands)], ["เวฟที่ยืนยัน", number(data.economy?.waves)],
    ["เงินเข้า", number(data.economy?.moneyEarned)], ["เงินใช้ไป", number(data.economy?.moneySpent)],
    ["เพชรเข้า", number(data.economy?.diamondsEarned)], ["เพชรใช้ไป", number(data.economy?.diamondsSpent)]]);
  details("platform", [["Workers requests", number(data.platform?.workerRequests)], ["D1 rows read", number(data.platform?.rowsRead)],
    ["D1 rows written", number(data.platform?.rowsWritten)], ["CPU", number(data.platform?.cpu)],
    ["Latency", number(data.platform?.latency)], ["Errors", number(data.platform?.errors)]]);
  $("platform-note").textContent = data.platform?.note || "ยังไม่ได้เชื่อม metrics จริง";
  details("ad-summary", [["โหมดที่ตั้งในฐาน", data.settings?.adsMode || "OFF"], ["โหมดที่ใช้จริง", config.ads?.mode || "OFF"],
    ["รายได้ยืนยัน", data.advertisements?.confirmedRevenue == null ? "ไม่มีข้อมูลจริง" : number(data.advertisements.confirmedRevenue) + " " + (data.advertisements.currency || "")]]);
  table("ad-claims", ["โหมด", "สถานะ", "หลักฐานผู้ให้บริการ", "จำนวน"], (data.advertisements?.claims || []).map(row => [
    row.mode, row.status, row.provider_verification, number(row.count),
  ]));
  $("ad-note").textContent = data.advertisements?.note || "TEST และ callback ไม่ใช่รายได้หรือหลักฐานการดูจริง";
  $("backup-state").textContent = data.backup?.verified === true ? "มีหลักฐานที่บันทึกไว้ · ตรวจชนิดงานและเวลาประกอบ" : "ยังไม่มีหลักฐานการสำรองและกู้คืนจริง";
  $("backup-note").textContent = (data.backup?.note || "") + (data.backup?.asOf ? " · " + time(data.backup.asOf) : "");
  renderSettings(data.settings);
}
function renderSettings(settings = {}) {
  $("setting-maintenance").checked = settings.maintenance === true;
  $("setting-registration").checked = settings.registrationOpen === true;
  for (const input of document.querySelectorAll('input[name="budget"]')) input.checked = input.value === (settings.budgetLevel || "normal");
  for (const input of document.querySelectorAll('input[name="ads-mode"]')) input.checked = input.value === (settings.adsMode || "OFF");
  $("ads-test-option").disabled = config.environment === "production";
  $("ad-daily-limit").value = String(settings.adDailyLimit ?? 3);
  $("placement-toggles").replaceChildren(...Object.entries(PLACEMENTS).map(([id, label]) => {
    const row = element("label", undefined, "toggle"), text = element("span", label), input = element("input");
    input.type = "checkbox"; input.dataset.placement = id; input.checked = settings.placements?.[id] === true;
    row.append(text, input); return row;
  }));
  $("settings-revision").textContent = "การตั้งค่า revision " + number(settings.revision) + " · ทุกรายการมี audit log";
}
async function refresh() {
  if (refreshBusy) return;
  refreshBusy = true; $("refresh").disabled = true;
  try {
    const [nextConfig, data] = await Promise.all([request("/api/config"), request("/api/admin/overview")]);
    config = nextConfig;
    $("environment").textContent = config.environment || "ไม่ระบุ environment";
    renderOverview(data);
    notice("โหลดข้อมูลล่าสุดแล้ว · การต่อสู้ออนไลน์ อันดับ และการซื้อจริงยังปิดจนผ่านเกณฑ์", "success");
  } catch (error) { showError(error); }
  finally { refreshBusy = false; $("refresh").disabled = false; }
}
function setTab(name) {
  for (const button of document.querySelectorAll("[data-tab]")) button.setAttribute("aria-pressed", String(button.dataset.tab === name));
  for (const id of ["overview", "players", "settings"]) $("panel-" + id).hidden = id !== name;
}
async function findPlayers(cursor = "") {
  const version = ++searchVersion;
  $("next-page").disabled = true; $("previous-page").disabled = true;
  $("player-list-note").textContent = "กำลังค้นหา…";
  try {
    const data = await request("/api/admin/players?" + new URLSearchParams({ q: query, cursor }));
    if (version !== searchVersion) return;
    pageCursor = cursor; nextCursor = data.nextCursor;
    $("player-list").replaceChildren(...data.players.map(player => {
      const button = element("button", undefined, "player-row"); button.type = "button";
      button.append(element("strong", player.display_name), element("span", player.status === "suspended" ? "ถูกระงับ" : "ใช้งานได้", "player-state"), element("span", player.id, "mono"));
      button.addEventListener("click", () => loadPlayer(player.id));
      return button;
    }));
    $("player-list-note").textContent = data.players.length ? "พบในหน้านี้ " + data.players.length + " บัญชี" : "ไม่พบบัญชีที่ตรงคำค้น";
    $("next-page").disabled = !nextCursor;
    $("previous-page").disabled = cursorHistory.length === 0;
  } catch (error) { if (version === searchVersion) { $("player-list-note").textContent = "ค้นหาไม่สำเร็จ"; showError(error); } }
}
async function loadPlayer(id) {
  const version = ++detailVersion;
  try {
    const data = await request("/api/admin/players/" + encodeURIComponent(id));
    if (version !== detailVersion) return;
    activePlayer = data.player;
    $("detail-name").textContent = data.player.display_name;
    $("detail-id").textContent = data.player.id;
    details("detail-values", [["สถานะ", data.player.status === "suspended" ? "ถูกระงับ" : "ใช้งานได้"], ["Revision", number(data.state?.revision)],
      ["เงิน", number(data.state?.money)], ["เพชร", number(data.state?.diamonds)], ["เลเวล", number(data.state?.level)],
      ["เวฟ", number(data.state?.wave)], ["Prestige", number(data.state?.prestige)], ["สมัครเมื่อ", time(data.player.created_at)]]);
    $("detail-flags").textContent = "หมายเหตุ: " + (data.flags || []).map(flag => flag === "battle_verification_unavailable" ? "ระบบตรวจการต่อสู้ออนไลน์ยังไม่เปิด" : flag).join(" · ") + " — ไม่ใช่การตัดสินว่าโกง";
    $("detail-inventory").textContent = JSON.stringify({ inventory: data.state?.inventory, teams: data.state?.teams, modules: data.state?.modules }, null, 2);
    $("change-player-status").textContent = data.player.status === "suspended" ? "เปิดบัญชีคืน" : "ระงับบัญชี";
    $("change-player-status").disabled = data.player.id === session.player.id;
    table("transactions", ["คำสั่ง", "Revision", "เวลาไทย", "Transaction ID"], (data.transactions || []).map(row => [row.command, row.base_revision + " → " + row.result_revision, time(row.created_at), row.id]));
    $("player-detail").hidden = false;
    $("player-detail").scrollIntoView({ behavior: "instant", block: "start" });
  } catch (error) { if (version === detailVersion) showError(error); }
}
function confirmation({ title, description, summary = [], exact = "" }) {
  if (pendingConfirmation) return Promise.resolve(false);
  const focus = document.activeElement;
  $("confirmation-title").textContent = title;
  $("confirmation-description").textContent = description;
  $("confirmation-summary").replaceChildren(...summary.map(item => element("li", item)));
  $("confirmation-input-label").hidden = !exact;
  $("confirmation-input").value = "";
  $("confirmation-accept").disabled = Boolean(exact);
  $("confirmation").hidden = false;
  $("dashboard").inert = true;
  return new Promise(resolve => {
    pendingConfirmation = { resolve, focus, exact };
    (exact ? $("confirmation-input") : $("confirmation-cancel")).focus();
  });
}
function clearConfirmation(accepted) {
  if (!pendingConfirmation) return;
  if (accepted && pendingConfirmation.exact && $("confirmation-input").value.trim() !== pendingConfirmation.exact) return;
  const { resolve, focus } = pendingConfirmation;
  pendingConfirmation = null;
  $("confirmation").hidden = true; $("dashboard").inert = false;
  focus?.focus(); resolve(accepted);
}

for (const button of document.querySelectorAll("[data-tab]")) button.addEventListener("click", () => setTab(button.dataset.tab));
$("refresh").addEventListener("click", refresh);
$("player-search").addEventListener("submit", event => {
  event.preventDefault(); query = $("player-query").value.trim(); cursorHistory = []; pageCursor = "";
  activePlayer = null; detailVersion++; $("player-detail").hidden = true;
  void findPlayers();
});
$("next-page").addEventListener("click", () => { if (nextCursor) { cursorHistory.push(pageCursor); void findPlayers(nextCursor); } });
$("previous-page").addEventListener("click", () => { if (cursorHistory.length) void findPlayers(cursorHistory.pop()); });
$("confirmation-cancel").addEventListener("click", () => clearConfirmation(false));
$("confirmation-accept").addEventListener("click", () => clearConfirmation(true));
$("confirmation-input").addEventListener("input", () => { $("confirmation-accept").disabled = pendingConfirmation?.exact !== $("confirmation-input").value.trim(); });
document.addEventListener("keydown", event => {
  if (!pendingConfirmation) return;
  if (event.key === "Escape") { event.preventDefault(); clearConfirmation(false); }
  if (event.key === "Tab") {
    const controls = [...$("confirmation").querySelectorAll("button:not(:disabled),input")].filter(node => !node.closest("[hidden]"));
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});
$("change-player-status").addEventListener("click", async () => {
  if (!activePlayer) return;
  const target = { ...activePlayer }, status = target.status === "suspended" ? "active" : "suspended";
  const accepted = await confirmation({ title: status === "suspended" ? "ระงับบัญชีนี้?" : "เปิดบัญชีคืน?",
    description: target.display_name, exact: target.id,
    summary: ["Player ID: " + target.id, status === "suspended" ? "Session ของผู้เล่นจะถูกเพิกถอน" : "ผู้เล่นต้องเข้าสู่ระบบใหม่", "บันทึกผู้ดำเนินการและการเปลี่ยนแปลงใน audit log"] });
  if (!accepted) return;
  $("change-player-status").disabled = true;
  try {
    await request("/api/admin/players/" + encodeURIComponent(target.id) + "/status", { method: "POST", body: { status, confirmation: target.id } });
    notice("บันทึกสถานะบัญชีแล้ว", "success");
    await loadPlayer(target.id); await findPlayers(pageCursor);
  } catch (error) { showError(error); $("change-player-status").disabled = false; }
});
$("settings-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!snapshot?.settings) return;
  const limit = Number($("ad-daily-limit").value);
  if (!Number.isInteger(limit) || limit < 0 || limit > 3) { notice("จำกัดได้ 0–3 ครั้งต่อบัญชีต่อวัน", "error"); return; }
  const prior = snapshot.settings;
  const next = {
    maintenance: $("setting-maintenance").checked, registrationOpen: $("setting-registration").checked,
    budgetLevel: document.querySelector('input[name="budget"]:checked')?.value || "normal",
    adsMode: document.querySelector('input[name="ads-mode"]:checked')?.value || "OFF",
    adDailyLimit: limit,
    placements: Object.fromEntries([...document.querySelectorAll("[data-placement]")].map(input => [input.dataset.placement, input.checked])),
  };
  const changes = Object.fromEntries(Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(prior[key])));
  if (!Object.keys(changes).length) { notice("ยังไม่มีการเปลี่ยนแปลง"); return; }
  const expectedRevision = prior.revision;
  const labels = { maintenance: "Maintenance", registrationOpen: "รับบัญชีใหม่", budgetLevel: "นโยบายโควตา", adsMode: "โฆษณา", adDailyLimit: "ครั้งต่อวัน" };
  const describe = value => typeof value === "boolean" ? (value ? "เปิด" : "ปิด") : String(value);
  const summary = Object.entries(changes).flatMap(([key, value]) => key === "placements"
    ? Object.keys(PLACEMENTS).filter(id => value[id] !== prior.placements?.[id]).map(id => PLACEMENTS[id] + ": " + describe(value[id]))
    : [labels[key] + ": " + describe(prior[key]) + " → " + describe(value)]);
  if (!await confirmation({ title: "บันทึกการตั้งค่า?", description: "Environment: " + config.environment + " · revision " + expectedRevision, summary })) return;
  $("save-settings").disabled = true;
  try {
    await request("/api/admin/settings", { method: "POST", body: { expectedRevision, changes, confirmation: "APPLY_SETTINGS" } });
    await refresh();
    notice("บันทึกการตั้งค่าและ audit log แล้ว", "success");
  } catch (error) { showError(error); }
  finally { $("save-settings").disabled = false; }
});
$("export-stats").addEventListener("click", async () => {
  $("export-stats").disabled = true;
  try {
    const blob = await request("/api/admin/export?days=7", { blob: true }), url = URL.createObjectURL(blob);
    const link = element("a"); link.href = url; link.download = "zvt-statistics-7-days.csv"; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice("ส่งออกสถิติแล้ว เก็บไฟล์ในพื้นที่ส่วนตัว", "success");
  } catch (error) { showError(error); }
  finally { $("export-stats").disabled = false; }
});

installBackupTools({ confirmAction: confirmation });

async function init() {
  try {
    session = await request("/api/auth/session");
    if (!session.authenticated || session.player?.role !== "admin") {
      notice("บัญชีนี้ไม่มีสิทธิ์ผู้ดูแล กลับหน้าเกมเพื่อเข้าสู่บัญชีที่ได้รับอนุญาต", "error"); return;
    }
    $("admin-name").textContent = session.player.name;
    $("dashboard").hidden = false;
    await refresh();
  } catch (error) { showError(error); }
}
void init();
