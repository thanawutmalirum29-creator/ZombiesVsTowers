// Use the same scaled canvas hit test as a real tap. Do not call the
// tower popup functions or click a duplicate slot menu from the test.
export async function selectSlot(page, index = 0) {
  // Field entry is asynchronous: wait until the decoded map is visible before
  // deriving CSS pixels. Computing while hidden returns a zero-sized rectangle.
  const board = page.locator("#game");
  await board.waitFor({ state: "visible" });
  const point = await page.evaluate(async index => {
    const { state } = await import("/scr/core/state.js");
    const slot = state.buildSlots[index], canvas = document.getElementById("game");
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) throw Error("Cannot target a hidden field");
    return { x: slot.x * rect.width / canvas.width, y: slot.y * rect.height / canvas.height };
  }, index);
  await board.click({ position: point });
}
export const selectFirstSlot = page => selectSlot(page);
