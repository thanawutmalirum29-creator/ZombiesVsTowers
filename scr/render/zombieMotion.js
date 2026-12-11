// Frames for each enemy are consecutive, wrapping onto the next atlas row as needed.
export const POSES = 20;
export const POSE_TILE = 112;
export const POSE_COLUMNS = 16;
export const SOURCE_TILE = 96;

export const ZOMBIE_ART = Object.fromEntries([
  // Type, field size, visible half-height, seconds per full stride / flight cycle.
  ["ground_melee", 40, .46, .86],     ["swarm_fast", 32, .47, .52],
  ["armored_ground", 44, .47, 1.08],  ["brute_ground", 51, .46, 1.16],
  ["ground_ranged", 41, .47, .84],    ["siege_ground", 48, .47, 1.02],
  ["ground_lightning", 43, .47, .80], ["boss_ground", 60, .46, 1.20],
  ["air_melee", 46, .28, .76],        ["air_swarm", 36, .31, .50],
  ["air_ranged", 49, .45, .62],       ["air_gunship", 54, .35, .88],
  ["air_lightning", 49, .34, .68],    ["boss_air", 65, .41, 1.04],
].map(([type, size, halfHeight, period], row) => [type, { row, size, halfHeight, period }]));

export function poseFrame(phase) {
  const turns = phase / (Math.PI * 2);
  return Math.floor((turns - Math.floor(turns)) * POSES);
}
