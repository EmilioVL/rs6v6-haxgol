/* Rekick: the velocity of a moving ball kicked again, on its own (no room or index dependency) so
 * it can be tested directly. src/superpower.ts applyRekick does the room I/O and decides
 * which kicks get it (rekickEnabled in settings.ts).
 *
 * The engine adds kickStrength × invMass along the line from the kicker's centre to the ball's centre:
 * v_out = v_in + kick, so a ball coming AT the kicker loses what it brought and keeps part of its old line.
 * Here it leaves along the kick line at |kick| + carry, where a = v_in · n̂ is the incoming speed along that
 * line (negative = coming against the kick):
 *     a ≥ 0:  carry = a                                       (going the kick's way: its share adds, as in the engine)
 *     a < 0:  carry = (1 − opposedTax) × max(0, −a − |kick|)  (against it: only what it brings BEYOND this kick's
 *                                                              own launch counts, and taxed)
 * So a slow ball coming at the kicker leaves exactly as fast as a kick from rest — never faster, never slowed —
 * and the across part of its motion is dropped instead of bending the shot. Continuous everywhere: carry is 0 at
 * a = 0 from both sides and at −a = |kick|, so there is no jump in the angle or the speed.
 * That is the DASH rekick. A corner rebound only gets it when the ball comes faster than the kick, ramped in and
 * scaled down (cornerRekickVelocity below).
 */
export type Vec = { x: number; y: number };

// The rekicked velocity, or null when there is nothing to redirect (no kick, or a ball at rest).
export const rekickVelocity = (vIn: Vec, kick: Vec, opposedTax: number): Vec | null => {
  const j = Math.hypot(kick.x, kick.y);
  const s = Math.hypot(vIn.x, vIn.y);
  if (j < 1e-6 || s < 1e-6) return null;
  const nx = kick.x / j;
  const ny = kick.y / j;
  const a = vIn.x * nx + vIn.y * ny;
  const carry = a >= 0 ? a : (1 - opposedTax) * Math.max(0, -a - j);
  return { x: nx * (j + carry), y: ny * (j + carry) };
};

// The corner rebound (the first kick after a corner take, not in a dash). A ball that comes no faster than this kick
// launches (|v_in| ≤ |kick|) gets no rekick at all: null, the engine's plain sum stands. Once it comes `rampWidth`
// faster it gets the full rekick scaled by `power`, and in between a straight blend from the engine's result to that
// one, so nothing jumps at the threshold.
export const cornerRekickVelocity = (
  vIn: Vec,
  kick: Vec,
  opposedTax: number,
  rampWidth: number,
  power: number,
): Vec | null => {
  const over = Math.hypot(vIn.x, vIn.y) - Math.hypot(kick.x, kick.y);
  if (over <= 0 || rampWidth <= 0) return null;
  const full = rekickVelocity(vIn, kick, opposedTax);
  if (!full) return null;
  const w = Math.min(1, over / rampWidth);
  const ex = vIn.x + kick.x; // the engine's own result
  const ey = vIn.y + kick.y;
  return { x: ex + w * (power * full.x - ex), y: ey + w * (power * full.y - ey) };
};
