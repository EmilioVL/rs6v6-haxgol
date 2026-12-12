/* WHICH LINE DID THE BALL GO OUT OVER — the end line (corner / goal kick) or the sideline (throw-in)?
 * No room imports, so it can be tested directly; src/out.ts applies it every tick.
 *
 * When is it out (unchanged): over the END line when the whole ball is past it (|x| > mapBounds.x + radius)
 * and not in the goal mouth (|y| > goals.y); over the SIDELINE when |y| > mapBounds.y (the drawn line at
 * pitchCorner.y plus about a ball). What changed is WHICH line, near a corner:
 *
 *   Outside the corner, the 135° line through the pitch's corner (pitchCorner) splits the two: further past
 *   the end line than past the sideline → end line; otherwise → sideline. Away from the corners that is the
 *   same answer as before.
 *
 * Before, a sideline exit only counted while |x| < mapBounds.x. A ball that went out over the sideline with
 * its centre already past the end line wasn't out at all until it reached |x| > mapBounds.x + radius — and
 * then it was a corner. And a ball that crossed the end line first by a hair and then ran along outside
 * was the other way round, whatever its path. */
export type OutLine = "end" | "side" | null;

export const outLine = (
  x: number,
  y: number,
  o: { bounds: { x: number; y: number }; corner: { x: number; y: number }; goalY: number; radius: number },
): OutLine => {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const endOut = ax > o.bounds.x + o.radius && ay > o.goalY;
  const sideOut = ay > o.bounds.y;
  if (!endOut && !sideOut) return null;
  // How far past each drawn line: the side with more is the line it left by (the 135° diagonal).
  const pastEnd = ax - o.corner.x;
  const pastSide = ay - o.corner.y;
  if (pastEnd > 0 && pastSide > 0) return pastEnd > pastSide ? "end" : "side";
  return endOut ? "end" : "side";
};
