export function moduleArt(id) {
  const src = new URL(`../../assets/art/modules/${id}.webp`, import.meta.url);
  return `<img class="module-art" src="${src}" width="128" height="128" alt="">`;
}

const chestArt = new URL("../../assets/art/supply-crate.webp", import.meta.url);

export function syncBossChest(button, count) {
  if (button.dataset.count === String(count)) return;
  button.dataset.count = String(count);
  button.hidden = !count;
  if (!count) return;
  const label = `เปิดกล่องโมดูลบอส · คงเหลือ ${count.toLocaleString("th-TH")} กล่อง`;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = `<img src="${chestArt}" alt="" width="48" height="48">
    <span class="chest-count" aria-hidden="true">${count.toLocaleString("th-TH")}</span>`;
}
