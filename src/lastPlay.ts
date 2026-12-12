/* THE LAST PLAY'S PENALTY. After time up the match ends at the next stoppage, and a box
 * foul is a penalty WITHOUT the victim's claim: the referee gives it the moment it happens (or at time up, if its
 * claim window is still open). Only one: after the last-play penalty has been granted, a foul isn't another.
 * Pure, so it can be tested directly; matchClock.ts updateMatchClock acts on it. */

export type LastPlayCandidate = { team: number; canCallFoulUntil: number };

// `inBox`: fouled in the box he attacks (foul.ts isPenalty); `present`: still in the room.
export const lastPlayPenaltyVictim = <T extends LastPlayCandidate>(
  candidates: readonly T[],
  now: number,
  penaltyAlreadyGiven: boolean,
  inBox: (p: T) => boolean,
  present: (p: T) => boolean = () => true,
): T | undefined =>
  penaltyAlreadyGiven
    ? undefined
    : candidates.find((p) => (p.team === 1 || p.team === 2) && p.canCallFoulUntil > now && inBox(p) && present(p));
