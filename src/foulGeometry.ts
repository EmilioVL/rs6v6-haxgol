/* "Did this dash play the ball?" — the geometry on its own, with no room or index dependency, so it
 * can be tested directly. src/foul.ts keeps the room I/O, the booking meter and the cards.
 *
 * WHY THIS EXISTS AS ITS OWN MODULE (2026-09-12). Playing the ball exempts a dash from being a
 * foul, and that exemption hung entirely off one boolean, `slidePlayedBall`, set by a single
 * position test in handleBallTouch:
 *
 *     const isTouching = dist < contactDist + 0.1;
 *
 * 0.1 units of slack, where the player-vs-player test 8 lines into checkFoul had long needed 3 —
 * with a comment saying exactly why: the engine resolves the collision before we ever sample it.
 * That applies with MORE force to the ball. From rs5.hbs (player invMass 0.4, ball 1.235, combined
 * bCoef ≈ 0.26) a dash at ~9 into a stationary ball gives the ball Δv ≈ +8.6 and the player
 * Δv ≈ −2.8: the two separate at ~2.4 units per tick, more on an oblique hit where the ball leaves
 * sideways while the dasher carries straight on. By the frame onGameTick reads, the gap is several
 * units — far outside 0.1. The touch was simply never recorded, the flag stayed false, and the same
 * dash reached the opponent and read as a clean man-first foul.
 *
 * The fix is to stop inferring the touch from where things ENDED UP and read it from momentum
 * instead. The engine records every impulse; a ball that departs from its free-flight prediction was
 * hit by something. That witness survives the tick granularity, because the velocity change outlives
 * the overlap.
 *
 * NOT tunnelling. The earlier fix here assumed a dash could skip past the ball between two discrete
 * ticks; at ~9 units per tick against a 43-unit contact zone it cannot, and the engine resolves
 * every overlap anyway. The miss was always separation-before-sampling, which is why widening the
 * net geometrically kept leaving holes.
 */

export type Vec = { x: number; y: number };

const hypot = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy);

/* Did the ball's velocity BREAK from its free-flight prediction this tick — i.e. did something
 * transfer momentum into it?
 *
 * Haxball integrates a disc as `position += speed; speed = (speed + gravity) * damping`, so an
 * untouched ball's next velocity is fully determined by its current one. Anything else is a
 * collision. Pass the damping read LIVE off the disc rather than the global `ballDamping`: a struck
 * powershot runs on its own heavier drag (settings.ts powershot.dragDamping) and would otherwise
 * read as a permanent strike. Curve gravity is folded into the prediction for the same reason.
 *
 * `minDelta` only has to clear numeric noise plus the small error from the curve decaying between
 * ticks — the real signal is an order of magnitude larger.
 */
export const ballStruck = (
  prevVel: Vec,
  vel: Vec,
  gravity: Vec,
  damping: number,
  minDelta: number,
): boolean => {
  const px = (prevVel.x + gravity.x) * damping;
  const py = (prevVel.y + gravity.y) * damping;
  return hypot(vel.x - px, vel.y - py) >= minDelta;
};

// Shortest distance from a point to the segment ab (the dasher's swept path this tick).
const distToSegment = (p: Vec, a: Vec, b: Vec): number => {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  if (len2 <= 0) return hypot(p.x - a.x, p.y - a.y); // stationary: the segment is a point
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby));
};

export type BallFirstInput = {
  vel: Vec; // the dash's PRE-contact velocity (foul.ts slidePrevVel), = its step this tick
  player: Vec; // the dasher, now
  contact: number; // playerRadius + ballRadius: the distance at which they touch
  ballNow: Vec;
  // Where the ball was at the START of this tick, and ONLY when it was struck this tick (null
  // otherwise). foul.ts passes game.ballPrev's position gated on ballStruck above.
  ballWhenStruck: Vec | null;
  // The nearest opponent inside the collision zone this tick, if any.
  victim: Vec | null;
  touchMargin: number; // slack on `contact` for "he is on the ball right now"
  sweptMargin: number; // slack on `contact` for "the ball sat on his swept path"
};

/* Did this dash play the ball BEFORE it reached the opponent? Two independent ways to conclude yes:
 *
 *   (a) he is within touching distance of the ball right now, or
 *   (b) the ball was struck this tick and sat on the path he swept through to get here.
 *
 * Both then have to clear the same ordering test: the ball must be EARLIER along the dash than the
 * man. Reaching the man first and the ball on the follow-through is still a foul.
 *
 * With no opponent in the collision zone this tick, `victim` is null and the ordering test is
 * vacuous — nothing was reached before the ball. That case matters more than it looks: the tick
 * that plays the ball and the tick that reaches the opponent are usually DIFFERENT ticks, so this
 * has to be able to answer "yes, he played it" with nobody alongside, and foul.ts latches the
 * result for the rest of the dash.
 */
export const dashPlayedBallFirst = (i: BallFirstInput): boolean => {
  const speed = hypot(i.vel.x, i.vel.y);
  if (speed <= 0) return false;
  const dirX = i.vel.x / speed;
  const dirY = i.vel.y / speed;
  // Signed distance along the dash line, measured from the dasher's current position.
  const along = (p: Vec) => (p.x - i.player.x) * dirX + (p.y - i.player.y) * dirY;
  // How far along the dash the MAN was reached; +Infinity when there is no man to come second to.
  const alongV = i.victim ? along(i.victim) : Infinity;

  // (a) Touching the ball right now. handleBallTouch's own test is far tighter (+0.1) and drives
  //     possession, offside and assists, so it stays exact — this looser one only decides whether a
  //     dash is exempt from being a foul.
  if (
    hypot(i.ballNow.x - i.player.x, i.ballNow.y - i.player.y) <= i.contact + i.touchMargin &&
    along(i.ballNow) < alongV
  ) {
    return true;
  }

  // (b) Struck this tick, on the path swept to get here. The start of that path is the current
  //     position less this tick's step — so this is a genuine "was the ball in contact with him at
  //     any point during the step", not a guess about how far back a touch might have happened.
  const b = i.ballWhenStruck;
  if (!b) return false;
  const start = { x: i.player.x - i.vel.x, y: i.player.y - i.vel.y };
  if (distToSegment(b, start, i.player) > i.contact + i.sweptMargin) {
    return false; // off the dash's path — a real off-ball challenge (or someone else's touch)
  }
  return along(b) < alongV; // reached the man at/before the ball ⇒ man first ⇒ still a foul
};

/* "Near full force, straight at him". Speed is the PRE-contact speed; alignment is the cosine
 * between the dash direction and the line to the opponent, so a glancing brush at pace doesn't
 * qualify. NOT a verdict on its own — see judgeDash for what it does and does not override.
 */
export const isHardDirectHit = (
  vel: Vec,
  from: Vec,
  to: Vec,
  minSpeed: number,
  minAlignment: number,
): boolean => {
  const speed = hypot(vel.x, vel.y);
  if (speed < minSpeed) return false;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = hypot(dx, dy) || 1;
  return (vel.x * dx + vel.y * dy) / (speed * d) >= minAlignment;
};

/* HOW COMMITTED the dash was, as a 0→1 scalar, for grading a foul that has already been decided.
 *
 * This replaces a hard boolean at `hardFoulSpeed` (6.0) in the booking floors. That threshold sits
 * in the MIDDLE of the real contact-speed distribution — settings.ts calibrates maxSlideSpeed on the
 * observation that "the dash decelerates before impact, so real contacts land ~5-7" — so a hair of
 * speed either side was the difference between a guaranteed yellow card and nothing at all, on the
 * speeds fouls actually happen at. Now it ramps.
 *
 * Alignment stays a GATE rather than a second ramp: it answers "was he aimed at the man or not",
 * which is a direction test, and ramping it too would quietly weaken the far-foul floor in the same
 * change that is meant to strengthen it. One dial moves at a time.
 */
export const dashHardness = (
  vel: Vec,
  from: Vec,
  to: Vec,
  speedMin: number,
  speedFull: number,
  minAlignment: number,
): number => {
  const speed = hypot(vel.x, vel.y);
  if (speed <= 0) return 0;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = hypot(dx, dy) || 1;
  if ((vel.x * dx + vel.y * dy) / (speed * d) < minAlignment) return 0; // not aimed at him
  if (speedFull <= speedMin) return speed >= speedFull ? 1 : 0; // degenerate: back to a step
  const t = (speed - speedMin) / (speedFull - speedMin);
  return t < 0 ? 0 : t > 1 ? 1 : t;
};

/* TWO PLAYERS DASHING INTO EACH OTHER — a 50/50, not a foul by either.
 *
 * Both are mid-dash, both moving fast enough that the contact would have been a foul on its own,
 * and each is CLOSING on the other. Neither committed more than the other, so the forces cancel:
 * nobody is fouled and nobody is injured. Without this the pair produced two fouls and two
 * injuries, and the free kick went to whichever of them hammered the claim button first — which
 * rewarded reflexes on the keyboard rather than anything that happened on the pitch.
 *
 * The speed bar matters: a player coasting out of a spent dash is not charging into anybody, and
 * letting that cancel a genuine hit would hand every fouler an excuse — dash in, and hope the
 * victim happens to be moving. Both sides must independently clear the foul speed floor.
 */
export const mutualCharge = (
  aVel: Vec,
  aPos: Vec,
  bVel: Vec,
  bPos: Vec,
  minSpeed: number,
): boolean => {
  if (hypot(aVel.x, aVel.y) <= minSpeed || hypot(bVel.x, bVel.y) <= minSpeed) return false;
  const closing = (v: Vec, from: Vec, to: Vec) =>
    v.x * (to.x - from.x) + v.y * (to.y - from.y) > 0;
  return closing(aVel, aPos, bPos) && closing(bVel, bPos, aPos);
};

export type DashVerdict =
  | "playedBall" // he played the ball first — exempt, and latch it for the rest of the dash
  | "clean" // nothing to punish this tick (no victim in range, or he's on the ball)
  | "foul"; // hand it to handleSlide: injury, booking meter, the lot

/* THE WHOLE DECISION for one dashing player on one tick, in one place.
 *
 * The ordering here IS the rule, so it is stated rather than left to emerge from the sequence of
 * early returns it replaced:
 *
 *   1. PLAYING THE BALL FIRST EXEMPTS EVERYTHING — including a full-force hit straight through the
 *      opponent afterwards. No foul, so no card and no injury. But it demands real evidence that he
 *      PLAYED it: in contact now, or a ball struck this tick on the path he swept. Proximity is not
 *      evidence, which is the distinction the whole rule rests on.
 *   2. No opponent in the collision zone → nothing to judge.
 *   3. Otherwise "on the ball, not the man" (raw centre distances — see the note below) excuses the
 *      contact, UNLESS it was a hard direct hit. This is the ONLY thing isHardDirectHit overrides:
 *      the weaker heuristic of merely being NEARER the ball than the man, which is satisfied by a
 *      dash that never touched the ball at all. Exempting hard hits on that basis would excuse
 *      exactly the clearest fouls in the game — a full-speed charge that happens to pass the ball
 *      on its way through someone.
 */
export const judgeDash = (
  i: BallFirstInput & {
    distToBall: number; // dasher → ball, centre to centre
    distToMan: number; // dasher → nearest opponent in the collision zone (Infinity if none)
    hardSpeed: number;
    hardAlignment: number;
    mutual: boolean; // the victim is dashing into HIM just as hard (mutualCharge)
  },
): DashVerdict => {
  if (dashPlayedBallFirst(i)) return "playedBall";
  if (!i.victim) return "clean";
  // A 50/50 between two committed dashes. Checked after the ball, so a dasher who genuinely played
  // it still gets the stronger `playedBall` verdict and keeps the latch for the rest of his dash.
  if (i.mutual) return "clean";
  if (
    i.distToBall <= i.distToMan &&
    !isHardDirectHit(i.vel, i.player, i.victim, i.hardSpeed, i.hardAlignment)
  ) {
    return "clean";
  }
  return "foul";
};

/* NOT A FUNCTION HERE ON PURPOSE — judgeDash's "on the ball, not the man" test compares RAW CENTRE
 * distances (distToBall <= nearestDist), and it should stay that way.
 *
 * It looks like a bug: a player touches the ball at playerRadius + ballRadius (21.6) but another
 * player at 2 × playerRadius (28), so the two sides of that comparison are measured from different
 * contact radii. Rewriting it to compare SURFACE gaps is the obvious "fix" and it is the wrong one —
 * `b - 21.6 <= m - 28` is `b <= m - 6.4`, i.e. uniformly STRICTER by 6.4 units, so it books MORE
 * dashes, not fewer. The case that settles it: in contact with the ball (21.6) with an opponent
 * overlapping at 24 reads clean under the raw test and a FOUL under surface gaps.
 *
 * The 6.4 the raw comparison carries is slack in the BALL's favour, which is the direction this
 * whole rule wants. Leave it raw.
 */

/* WAS THE FOUL IN THE BOX? — the spot is where the FOULED player stood (his centre). `team` = his team:
 * red (1) attacks +x, so a red player fouled at x ≥ box.x is in the box he attacks; blue, at x ≤ −box.x.
 *
 * A spot past the goal line (|x| > mapBounds.x) used to be outside the box: a player carried over the line by his
 * own run and fouled there — beside the post, ball still in play — got a FREE KICK, which freeKick then clamped back
 * onto the pitch, inside the box. As in football, a foul off the pitch is judged at the nearest point of the
 * boundary: past the goal line counts as on it, so beside the goal and within the box's width it is a penalty.
 */
export const inPenaltyArea = (team: number, at: Vec, box: Vec): boolean => {
  const attacking = team === 1 ? 1 : -1;
  return Math.sign(at.x) === attacking && Math.abs(at.x) >= box.x && Math.abs(at.y) <= box.y;
};
