import { mapBounds, freeKickBlockRadius, defaults } from "./settings";

/* FREE-KICK DEFENDER PLACEMENT — pure (no room access), so it can be tested across the whole pitch.
 *
 * The behaviour players know is KEPT: each defender is pushed a random 50–250 units goal-side of the
 * ball at his own height, and one who is already deeper than that stays where he is. This is not a
 * wall: most free kicks leave the defence as loose as before.
 *
 * What changed is that the result is now always SAFE. The old push only moved x, ignored everything
 * around it, and ran BEFORE the force-field disc was placed — so near a box it squeezed defenders into
 * narrow gaps (reported): a target inside the force field got shoved out by the disc in whatever
 * direction the overlap resolved; "up to 250 behind the ball" reached the goal line, the posts and the
 * net; a defender by the touchline stayed pressed against it; and two could land on the same spot.
 * Now every target is:
 *   • outside the force field (radius + a player + a little air), so the disc never has to shove anyone;
 *   • at least FK_GOAL_LINE_CLEARANCE off the goal line and FK_TOUCHLINE_CLEARANCE off the touchline;
 *   • clear of every other player, attackers included.
 * When the random push can't satisfy that at his height (a free kick just outside the box leaves only a
 * thin strip behind the circle), he goes to the nearest free point just outside the circle, preferring
 * the goal side — only then does anything wall-like form, and only because there's no room otherwise.
 *
 * And NEVER UPFIELD (2026-10-28): no defender ends further from his own goal than he stood. A deep one
 * whose own spot wasn't free (a team-mate touching him) used to be sent round the circle by the ball —
 * across the pitch, in the worst case — and one inside the goal-line clearance was pulled out of it. Now
 * he is nudged off whoever he touches without losing depth, the clearance only stops a push from taking
 * him deeper than it, and the ring by the ball only offers points at least as deep as he was.
 */
export const FK_GOAL_LINE_CLEARANCE = 40;
export const FK_TOUCHLINE_CLEARANCE = 20;

type Pt = { x: number; y: number };

export const placeFreeKickDefenders = (
  ball: Pt,
  goalDir: 1 | -1, // which way the defenders' own goal is from the ball (+x or −x)
  defenders: (Pt & { id: number })[],
  others: Pt[], // everyone who is NOT being moved (the attacking side)
  rand: () => number = Math.random,
): Map<number, Pt> => {
  const R = freeKickBlockRadius + defaults.playerRadius + 4; // just outside the force field
  const gap = 2 * defaults.playerRadius + 4; // centre to centre: nobody starts overlapping
  const maxX = mapBounds.x - FK_GOAL_LINE_CLEARANCE;
  const maxY = mapBounds.y - FK_TOUCHLINE_CLEARANCE;
  const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  const depth = (p: Pt) => goalDir * p.x; // how far toward the defenders' own goal
  // The goal-line clearance on his own end: a push never takes him past it, but one already past it
  // (deeper) keeps his depth. The far end and the touchlines are always clamped.
  const ownLimit = (d: Pt) => Math.max(maxX, depth(d));
  const clamp = (p: Pt, d: Pt): Pt => ({
    x: goalDir > 0 ? Math.max(-maxX, Math.min(ownLimit(d), p.x)) : Math.min(maxX, Math.max(-ownLimit(d), p.x)),
    y: Math.max(-maxY, Math.min(maxY, p.y)),
  });
  const legal = (p: Pt, d: Pt, anyDepth = false) =>
    depth(p) <= ownLimit(d) && -depth(p) <= maxX && Math.abs(p.y) <= maxY && dist(p, ball) >= R &&
    (anyDepth || depth(p) >= depth(d) - 1e-9); // never upfield of where he stood
  const goalSide = (p: Pt) => goalDir * (p.x - ball.x) >= 0;

  // Closest to the ball first: he's the one most in the way, so he gets first pick.
  const order = [...defenders].sort((a, b) => dist(a, ball) - dist(b, ball));
  const placed: Pt[] = [];
  const out = new Map<number, Pt>();
  // A spot is free if it clears the attackers, the defenders already placed, and the CURRENT spots of
  // the defenders still to come (one of them may well stay where he is).
  const isFree = (p: Pt, selfIdx: number) =>
    others.every((o) => dist(o, p) >= gap) &&
    placed.every((o) => dist(o, p) >= gap) &&
    order.every((o, i) => i <= selfIdx || dist(o, p) >= gap);

  order.forEach((d, idx) => {
    let pick: Pt | null = null;
    // 1) The usual push: random depth goal-side, his own height, never pulled back toward the ball.
    for (let t = 0; t < 12 && !pick; t++) {
      const cx = ball.x + goalDir * (50 + rand() * 200);
      const x = goalDir > 0 ? Math.max(d.x, cx) : Math.min(d.x, cx);
      const c = clamp({ x, y: d.y }, d);
      if (legal(c, d) && isFree(c, idx)) pick = c;
    }
    // The nearest free point to him on rings around `centre`, on the goal side of the ball if there is one.
    const nearestOnRings = (centre: Pt, rings: number[], anyDepth = false): Pt | null => {
      let best: Pt | null = null;
      let bestScore = Infinity;
      for (const ring of rings) {
        for (let k = 0; k < 72; k++) {
          const a = (k * 2 * Math.PI) / 72;
          const p = { x: centre.x + Math.cos(a) * ring, y: centre.y + Math.sin(a) * ring };
          if (!legal(p, d, anyDepth) || !isFree(p, idx)) continue;
          const score = dist(p, d) + (goalSide(p) ? 0 : 10000); // goal side always wins
          if (score < bestScore) {
            bestScore = score;
            best = p;
          }
        }
      }
      return best;
    };
    // 2) That spot is taken (someone touching him) or not allowed: nudge him off where the push meant to
    //    put him — his own spot when he's already deep, a typical push behind the ball otherwise.
    const target = clamp({ x: goalDir > 0 ? Math.max(d.x, ball.x + 150) : Math.min(d.x, ball.x - 150), y: d.y }, d);
    if (!pick) pick = nearestOnRings(target, [gap / 2, gap, 1.5 * gap, 2 * gap, 3 * gap]);
    // 3) Still nothing (he's inside the circle and the strip behind it is thin): the nearest free point
    //    just outside the circle, as deep as he was. Two wider rings behind it in case the first is crowded.
    if (!pick) pick = nearestOnRings(ball, [R + 0.5, R + gap, R + 2 * gap]);
    // 4) The ONE exception: a free kick on his own goal line, with him level or behind it, leaves no point
    //    outside the circle as deep as he is. Staying inside it would let the disc shove him out any which
    //    way, so he takes the nearest point outside it instead.
    if (!pick) pick = nearestOnRings(ball, [R + 0.5, R + gap, R + 2 * gap], true);
    // 5) Nowhere at all (the smoke test checks): stay where he is, inside the lines.
    if (!pick) pick = clamp(d, d);
    out.set(d.id, pick);
    placed.push(pick);
  });
  return out;
};
