// Rasterize a small deforming mesh once offline. Every battlefield draw then
// reads one finished cel, regardless of how many enemies share this animation.
export function drawSpriteMesh(ctx, texture, move, sourceTile, tile) {
  const pad = (tile - sourceTile) / 2;
  const step = 4;
  const verts = [];
  const pixels = ctx.createImageData(tile, tile);
  const src = texture.data, dst = pixels.data;
  for (let y = 0; y <= sourceTile; y += step) {
    const line = [];
    for (let x = 0; x <= sourceTile; x += step) {
      const [vx, vy] = move(x, y);
      line.push({ x: vx + pad, y: vy + pad, u: x, v: y });
    }
    verts.push(line);
  }
  function triangle(a, b, c) {
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - a.x, by = c.y - a.y;
    const det = ax * by - ay * bx;
    if (Math.abs(det) < .001) return;
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
    const x1 = Math.min(tile - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
    const y1 = Math.min(tile - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + .5 - a.x, py = y + .5 - a.y;
        const s = (px * by - py * bx) / det, t = (ax * py - ay * px) / det;
        if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue;
        const u = Math.floor(3 * (a.u + s * (b.u - a.u) + t * (c.u - a.u)));
        const v = Math.floor(3 * (a.v + s * (b.v - a.v) + t * (c.v - a.v)));
        const from = (v * texture.width + u) * 4;
        if (!src[from + 3]) continue;
        dst.set(src.subarray(from, from + 4), (y * tile + x) * 4);
      }
    }
  }
  for (let j = 1; j < verts.length; j++) {
    for (let i = 1; i < verts[j].length; i++) {
      const a = verts[j-1][i-1], b = verts[j-1][i], c = verts[j][i], d = verts[j][i-1];
      triangle(a, b, c);
      triangle(a, c, d);
    }
  }
  ctx.putImageData(pixels, 0, 0);
}
