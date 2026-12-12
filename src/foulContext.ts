/* WHERE AND WHEN A FOUL HAPPENS. Three adjustments on top of src/foul.ts handleSlide:
 *   1. STOPPED A COUNTER → at least a yellow (counterFloor), like the last man: a tactical foul is about the
 *      situation, not the force.
 *   2. FAR FROM HIS OWN GOAL → less 🦽 (ambulanceFrom): the bar for an ambulance climbs from injuryLevels.ambulance
 *      .from in the fouler's own third to .fromFar in the attacking third. The card side is untouched.
 *   3. IN HIS OWN BOX GOING FOR THE BALL → a softer card (ownBoxForBall): the penalty already punishes it.
 * Pure (positions in, numbers out) so each case can be tested directly; foul.ts reads the room.
 */
import { counterMinSpeed, counterWindowMs, freeKickBlockRadius, injuryLevels, mapBounds } from "./settings";

type Vec = { x: number; y: number };
type Team = 1 | 2;

// The goal a team defends: team 1 the left one (−x), team 2 the right one (+x).
export const ownGoalX = (team: Team): number => (team === 1 ? -mapBounds.x : mapBounds.x);
// How far from his own goal line a point is, along the pitch: 0 on it, 2·mapBounds.x on the other one.
export const fromOwnGoal = (team: Team, at: Vec): number => Math.abs(at.x - ownGoalX(team));
const third = (2 * mapBounds.x) / 3;

// 2. The weight a foul needs to be a 🦽, by where the victim was (from the fouler's goal).
export const ambulanceFrom = (foulerTeam: Team, at: Vec): number => {
  const { from, fromFar } = injuryLevels.ambulance;
  const t = Math.min(1, Math.max(0, (fromOwnGoal(foulerTeam, at) - third) / third));
  return from + (fromFar - from) * t;
};

export type CounterScene = {
  foulerTeam: Team;
  foulerId: number;
  victimAt: Vec;
  victimVel: Vec; // read after the contact, so a head-on hit can have slowed it: the ball's counts too
  ball: Vec;
  ballVel: Vec;
  players: { id: number; team: number; at: Vec }[]; // everybody on the pitch
  wonBy: { team: Team; at: number } | null; // the last change of possession (Game.possessionWon)
  now: number;
};

// 1. Was this foul stopping a counterattack? See settings.ts (counterWindowMs) for the four conditions.
export const stoppedCounter = (s: CounterScene): boolean => {
  const attackers: Team = s.foulerTeam === 1 ? 2 : 1;
  if (!s.wonBy || s.wonBy.team !== attackers || s.now - s.wonBy.at > counterWindowMs) return false;
  // Going at the fouler's goal: the victim (or the ball he plays) moving along the pitch, toward it.
  const toGoal = Math.sign(ownGoalX(s.foulerTeam));
  if (Math.max(s.victimVel.x * toGoal, s.ballVel.x * toGoal) < counterMinSpeed) return false;
  // Not in the victim's attacking third (the fouler's own third): there the counter has already arrived.
  if (fromOwnGoal(s.foulerTeam, s.victimAt) < third) return false;
  // Numbers between the ball and the goal: attackers level with the ball or ahead count; the fouler doesn't.
  const ballD = fromOwnGoal(s.foulerTeam, s.ball);
  const ahead = (team: number, margin: number) =>
    s.players.filter((p) => p.team === team && p.id !== s.foulerId && fromOwnGoal(s.foulerTeam, p.at) <= ballD + margin).length;
  return ahead(attackers, 30) >= ahead(s.foulerTeam, 0);
};

// 3. In his own box, going for the ball: the victim in the box the fouler defends, the ball close, and not behind
//    the victim (the from-behind test of foul.ts: `ballBehind`).
export const ownBoxForBall = (foulerTeam: Team, victimAt: Vec, box: Vec, ballDist: number, ballBehind: boolean): boolean => {
  const defending = Math.sign(ownGoalX(foulerTeam));
  const inBox = Math.sign(victimAt.x) === defending && Math.abs(victimAt.x) >= box.x && Math.abs(victimAt.y) <= box.y;
  return inBox && ballDist <= freeKickBlockRadius && !ballBehind;
};
