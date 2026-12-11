export function icon(name) {
  return `<i class="ico i-${name}" aria-hidden="true"></i>`;
}

const campaignCurrencies = {
  money: { iconName: "coin", className: "credit", unit: "เหรียญ" },
  diamond: { iconName: "gem", className: "crystals", unit: "เพชร" },
};
const challengeCurrencies = {
  money: { iconName: "challenge-coin", className: "challenge-credit", unit: "เหรียญท้าทาย" },
  diamond: { iconName: "challenge-gem", className: "challenge-crystals", unit: "เพชรท้าทาย" },
};

export function getCurrency(type, challenge = false) {
  return (challenge ? challengeCurrencies : campaignCurrencies)[type];
}

export function currencyAmount(type, value, showUnit = false, challenge = false) {
  const { iconName, className, unit } = getCurrency(type, challenge);
  const number = Number(value).toLocaleString("en-US");
  return `<span class="currency-amount ${className}">${icon(iconName)}<b class="currency-value">${number}</b><span class="${showUnit ? "currency-unit" : "currency-unit-hidden"}"> ${unit}</span></span>`;
}

export function rewardAmounts(money, diamonds, { challenge = false, showUnit = false } = {}) {
  return [
    money && currencyAmount("money", money, showUnit, challenge),
    diamonds && currencyAmount("diamond", diamonds, showUnit, challenge),
  ].filter(Boolean).join(" ");
}
