import { icon, rewardAmounts } from "./gameIcons.js";

const notices = [];
let activeText = null;

export function showToast(text, color = "#baff3d", rewards = null, symbol = null) {
  if (!text || text === activeText || notices.some(notice => notice.text === text)) return;
  notices.push({ text, color, rewards, symbol });
  if (activeText === null) showNext();
}

function showNext() {
  const { text, color, rewards, symbol } = notices.shift();
  const toast = document.getElementById("uxToast");
  activeText = text;
  toast.style.setProperty("--toast-color", color);
  toast.textContent = text;
  if (symbol) toast.insertAdjacentHTML("afterbegin", icon(symbol) + " ");
  if (rewards) toast.insertAdjacentHTML("beforeend", " " + rewardAmounts(rewards.money, rewards.diamonds));
  toast.classList.add("app-toast-in");
  setTimeout(() => {
    toast.classList.remove("app-toast-in");
    setTimeout(() => {
      toast.textContent = "";
      activeText = null;
      if (notices.length) showNext();
    }, 200);
  }, 2400);
}
