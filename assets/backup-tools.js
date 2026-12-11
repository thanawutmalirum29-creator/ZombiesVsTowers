const $ = id => document.getElementById(id);
const element = tag => document.createElement(tag);

/** Local key generation/decryption only. This module has no network transport. */
export function installBackupTools({ confirmAction } = {}) {
  if (typeof confirmAction !== "function") throw TypeError("Backup tools require an explicit confirmation UI");
  const confirmation = confirmAction;
  let privateBackupPem = "";
// These tools never call request()/fetch(). Only a public key is copied out;
// the owner retains the private PEM on their own device, outside GitHub.
function base64Bytes(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) throw Error("รูปแบบไฟล์เข้ารหัสไม่ถูกต้อง");
  const binary = atob(value), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function pem(bytes, label) {
  let binary = "";
  for (const value of new Uint8Array(bytes)) binary += String.fromCharCode(value);
  return "-----BEGIN " + label + "-----\n" + btoa(binary).match(/.{1,64}/g).join("\n") + "\n-----END " + label + "-----\n";
}
function downloadPrivateFile(value, name, type) {
  const url = URL.createObjectURL(new Blob([value], { type })), link = element("a");
  link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("generate-backup-key").addEventListener("click", async () => {
  if (!await confirmation({ title: "สร้างกุญแจสำรองใหม่?", description: "สร้างในเครื่องนี้เท่านั้น ไม่มีการเปลี่ยนค่า GitHub หรือฐานข้อมูลให้อัตโนมัติ",
    summary: ["ดาวน์โหลด Private PEM แล้วเก็บส่วนตัวแยกจาก backup", "ใส่เฉพาะ Public PEM ลง BACKUP_PUBLIC_KEY", "ถ้ามีกุญแจเดิม ต้องเก็บไว้ถอดรหัส backup เก่าด้วย"] })) return;
  $("generate-backup-key").disabled = true;
  $("backup-tool-message").textContent = "กำลังสร้างกุญแจในเครื่อง…";
  try {
    if (!crypto.subtle) throw Error("browser นี้ยังไม่รองรับเครื่องมือเข้ารหัสบน HTTPS");
    const pair = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
    const [publicBytes, privateBytes] = await Promise.all([crypto.subtle.exportKey("spki", pair.publicKey), crypto.subtle.exportKey("pkcs8", pair.privateKey)]);
    $("backup-public-key").value = pem(publicBytes, "PUBLIC KEY");
    privateBackupPem = pem(privateBytes, "PRIVATE KEY");
    $("backup-key-output").hidden = false;
    $("backup-tool-message").textContent = "สร้างแล้ว กดดาวน์โหลด Private PEM ก่อนปิดหน้านี้ ไม่มีการส่งกุญแจออกจาก browser";
  } catch (error) { $("backup-tool-message").textContent = error.message || "สร้างกุญแจไม่สำเร็จ"; }
  finally { $("generate-backup-key").disabled = false; }
});
$("copy-backup-public").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("backup-public-key").value); $("backup-tool-message").textContent = "คัดลอก Public PEM แล้ว ใส่ใน GitHub Environment variable BACKUP_PUBLIC_KEY"; }
  catch { $("backup-public-key").focus(); $("backup-public-key").select(); $("backup-tool-message").textContent = "เลือก Public PEM ไว้แล้ว ใช้คำสั่งคัดลอกของอุปกรณ์"; }
});
$("download-backup-private").addEventListener("click", () => {
  if (!privateBackupPem) return;
  downloadPrivateFile(privateBackupPem, "zvt-backup-private-key.pem", "application/x-pem-file");
  $("backup-tool-message").textContent = "ตรวจว่าไฟล์ Private PEM บันทึกแล้ว เก็บในที่ส่วนตัวและสำรองกุญแจแยกจากข้อมูล";
});
$("decrypt-backup").addEventListener("click", async () => {
  const encryptedFile = $("encrypted-backup-file").files[0], keyFile = $("backup-private-file").files[0];
  if (!encryptedFile || !keyFile) { $("backup-tool-message").textContent = "เลือกทั้งไฟล์ .zvtbackup และ Private PEM ก่อน"; return; }
  if (encryptedFile.size > 64 * 1024 * 1024 || keyFile.size > 16384) {
    $("backup-tool-message").textContent = "ไฟล์ใหญ่เกินขอบเขตเครื่องมือมือถือ ใช้เครื่องมือ offline ที่ตรวจสอบแล้วบนเครื่องผู้ดูแล"; return;
  }
  $("decrypt-backup").disabled = true;
  $("backup-tool-message").textContent = "กำลังถอดรหัสในเครื่อง ไม่มีการอัปโหลด…";
  try {
    const envelope = JSON.parse(await encryptedFile.text()), privateText = (await keyFile.text()).trim();
    if (envelope.format !== "zvt-encrypted-backup-v1" || envelope.algorithm !== "RSA-OAEP-SHA256+AES-256-GCM") throw Error("ไฟล์สำรองไม่ใช่รูปแบบที่รองรับ");
    if (!privateText.startsWith("-----BEGIN PRIVATE KEY-----") || !privateText.endsWith("-----END PRIVATE KEY-----")) throw Error("ต้องใช้ Private PEM แบบ PKCS8 ที่ดาวน์โหลดไว้");
    const privateBytes = base64Bytes(privateText.replace("-----BEGIN PRIVATE KEY-----", "").replace("-----END PRIVATE KEY-----", "").replace(/\s/g, ""));
    const iv = base64Bytes(envelope.iv);
    if (iv.length !== 12) throw Error("IV ของไฟล์สำรองไม่ถูกต้อง");
    const key = await crypto.subtle.importKey("pkcs8", privateBytes, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
    const rawAes = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, key, base64Bytes(envelope.wrappedKey));
    if (rawAes.byteLength !== 32) throw Error("กุญแจข้อมูลสำรองไม่ถูกต้อง");
    const aes = await crypto.subtle.importKey("raw", rawAes, "AES-GCM", false, ["decrypt"]);
    const sql = await crypto.subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, aes, base64Bytes(envelope.ciphertext));
    downloadPrivateFile(sql, "zvt-restored-private-backup.sql", "application/sql");
    $("backup-tool-message").textContent = "ถอดรหัสและดาวน์โหลด SQL แล้ว ยังไม่ได้ restore ลงฐานข้อมูล เก็บไฟล์นี้เป็นข้อมูลส่วนตัว";
  } catch {
    $("backup-tool-message").textContent = "ถอดรหัสไม่ได้ ตรวจรูปแบบไฟล์และกุญแจคู่กัน ไฟล์อาจถูกแก้ไข ไม่มีข้อมูลถูกส่งหรือเขียนทับฐาน";
  } finally {
    $("decrypt-backup").disabled = false;
    $("backup-private-file").value = "";
  }
});

}

if (globalThis.document?.body?.dataset.backupTools === "standalone") {
  let pending = null;
  function close(accepted) {
    if (!pending) return;
    const current = pending; pending = null;
    $("confirmation").hidden = true;
    $("backup-page").inert = false;
    current.focus?.focus(); current.resolve(accepted);
  }
  function confirmAction({ title, description, summary = [] }) {
    if (pending) return Promise.resolve(false);
    $("confirmation-title").textContent = title;
    $("confirmation-description").textContent = description;
    $("confirmation-summary").replaceChildren(...summary.map(text => { const item = element("li"); item.textContent = text; return item; }));
    const focus = document.activeElement;
    $("backup-page").inert = true; $("confirmation").hidden = false;
    return new Promise(resolve => { pending = { resolve, focus }; $("confirmation-cancel").focus(); });
  }
  $("confirmation-cancel").addEventListener("click", () => close(false));
  $("confirmation-accept").addEventListener("click", () => close(true));
  document.addEventListener("keydown", event => {
    if (!pending) return;
    if (event.key === "Escape") { event.preventDefault(); close(false); }
    if (event.key === "Tab") {
      const first = $("confirmation-cancel"), last = $("confirmation-accept");
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  installBackupTools({ confirmAction });
}
