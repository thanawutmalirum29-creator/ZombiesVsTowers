// Versioned arithmetic for the private Online battle kernel.
// Every operation below has an explicit order and iteration count. Native
// implementation-approximated transcendental functions are never called.
// This defines combat rules, not a tolerance comparator. Any algorithm/bound
// change requires a new math/ruleset version. Legacy/global Math is untouched.
export const BATTLE_RULESET_VERSION = 'survival-s2-online-alpha-2';
export const BATTLE_MATH_VERSION = 'zvt-binary64-spatial-1';
export const KERNEL_SNAPSHOT_VERSION = 2;
// Server tower validation uses TOWER_TYPES.maxLevel || MAX_TOWER_LEVEL.
// The generator verifies this ceiling against that same catalog before build.
export const BATTLE_MATH_LIMITS = Object.freeze({ maxAngle: 1048576, maxIntegerExponent: 29 });

export function createBattleMath({ maxAngle, maxIntegerExponent } = BATTLE_MATH_LIMITS) {
  const PI = 3.141592653589793, HALF = 1.5707963267948966;
  const QUARTER = 0.7853981633974483, TAU = 6.283185307179586;
  const TAN_EIGHTH = 0.41421356237309503;
  const floor = globalThis.Math.floor, round = globalThis.Math.round;
  const bits = new DataView(new ArrayBuffer(8));
  const abs = value => value < 0 ? -value : value;
  const negative = value => value < 0 || Object.is(value, -0);

  function sqrt(value) {
    if (value === 0 || value === Infinity) return value;
    if (!Number.isFinite(value) || value < 0) return NaN;
    let scale = 1;
    if (value < 2.2250738585072014e-308) { value *= 18014398509481984; scale = 7.450580596923828e-9; }
    bits.setFloat64(0, value, false);
    const exponent = ((bits.getUint32(0, false) >>> 20) & 2047) - 1023;
    bits.setUint32(0, (floor(exponent / 2) + 1023) << 20, false);
    bits.setUint32(4, 0, false);
    let result = bits.getFloat64(0, false);
    // The normalized initial estimate is within a factor of two. Eight fixed
    // Newton steps define the returned binary64 value; no tolerance stop rule.
    for (let i = 0; i < 8; i++) result = (result + value / result) * 0.5;
    return result * scale;
  }

  function hypot(...values) {
    let largest = 0, nan = false;
    for (const value of values) {
      if (value === Infinity || value === -Infinity) return Infinity;
      if (!Number.isFinite(value)) { nan = true; continue; }
      const magnitude = abs(value); if (magnitude > largest) largest = magnitude;
    }
    if (nan) return NaN;
    if (largest === 0) return 0;
    let sum = 0;
    for (const value of values) { const normalized = value / largest; sum += normalized * normalized; }
    return largest * sqrt(sum);
  }

  function atanSmall(value) {
    const square = value * value; let term = value, sum = value;
    for (let n = 1; n <= 24; n++) { term *= -square; sum += term / (2 * n + 1); }
    return sum;
  }
  function atanUnit(value) {
    return value > TAN_EIGHTH ? QUARTER + atanSmall((value - 1) / (value + 1)) : atanSmall(value);
  }
  function atan2(y, x) {
    if (Number.isNaN(y) || Number.isNaN(x)) return NaN;
    const sign = negative(y) ? -1 : 1;
    if (y === Infinity || y === -Infinity) return sign * ((x === Infinity || x === -Infinity) ? (x > 0 ? QUARTER : 3 * QUARTER) : HALF);
    if (x === Infinity || x === -Infinity) return x > 0 ? (sign < 0 ? -0 : 0) : sign * PI;
    if (y === 0) return negative(x) ? sign * PI : y;
    if (x === 0) return sign * HALF;
    const ax = abs(x), ay = abs(y);
    let angle = ay <= ax ? atanUnit(ay / ax) : HALF - atanUnit(ax / ay);
    if (x < 0) angle = PI - angle;
    return sign < 0 ? -angle : angle;
  }

  function sinSmall(value) {
    const square = value * value; let term = value, sum = value;
    for (let n = 1; n <= 12; n++) { term *= -square / ((2 * n) * (2 * n + 1)); sum += term; }
    return sum;
  }
  function cosSmall(value) {
    const square = value * value; let term = 1, sum = 1;
    for (let n = 1; n <= 12; n++) { term *= -square / ((2 * n - 1) * (2 * n)); sum += term; }
    return sum;
  }
  function reduced(value) {
    if (!Number.isFinite(value)) return [NaN, 0];
    // The combat domain is bounded; do not make an undocumented large-angle
    // accuracy claim or silently call host libm for an exceptional input.
    if (abs(value) > maxAngle) throw Error('Deterministic combat angle exceeds the defined domain');
    const remainder = value % TAU, quadrant = round(remainder / HALF);
    return [remainder - quadrant * HALF, ((quadrant % 4) + 4) % 4];
  }
  function sin(value) {
    if (value === 0) return value;
    const [x, quadrant] = reduced(value);
    if (quadrant === 0) return sinSmall(x);
    if (quadrant === 1) return cosSmall(x);
    if (quadrant === 2) return -sinSmall(x);
    return -cosSmall(x);
  }
  function cos(value) {
    const [x, quadrant] = reduced(value);
    if (quadrant === 0) return cosSmall(x);
    if (quadrant === 1) return -sinSmall(x);
    if (quadrant === 2) return -cosSmall(x);
    return sinSmall(x);
  }
  function asin(value) {
    if (value === 0) return value;
    if (!Number.isFinite(value) || abs(value) > 1) return NaN;
    if (value === 1 || value === -1) return value * HALF;
    return atan2(value, sqrt((1 - value) * (1 + value)));
  }
  function pow(base, exponent) {
    // Every exponent in the pinned kernel is an integer (upgrade levels or
    // geometric squares). The new rule explicitly defines multiplication
    // order; host exponentiation/libm is not a permitted fallback.
    if (!Number.isSafeInteger(exponent) || abs(exponent) > maxIntegerExponent)
      throw Error('Deterministic combat exponent exceeds the defined domain');
    let n = abs(exponent), factor = base, result = 1;
    while (n > 0) {
      if (n % 2 === 1) result *= factor;
      n = floor(n / 2);
      if (n > 0) factor *= factor;
    }
    return exponent < 0 ? 1 / result : result;
  }
  return Object.freeze({ sqrt, hypot, atan2, sin, cos, asin, pow });
}
