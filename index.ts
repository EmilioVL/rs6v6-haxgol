import HaxballJS from "haxball.js";
import { isCommand, handleCommand } from "./src/command";
import { sendMessage } from "./src/message";
import {
  handleBallOutOfBounds,
  handleBallInPlay,
  clearThrowInBlocks,
  unlockPenaltyBall,
  rejectSetPieceKick,
  rejectHeldKick,
  coverPenaltyRole,
} from "./src/out";
import { checkAllX, rotateBall, applyDashShot, applyRekick, clearExpiredDashIcons } from "./src/superpower";
import { handleLastTouch } from "./src/offside";
import { checkFoul, announceCards, decayFoulAccum, showCardsOnExit } from "./src/foul";
import * as fs from "fs";
import { applySlowdown } from "./src/slowdown";
import { applyRotation } from "./src/rotateBall";
import {
  updatePowershot,
  applyPowershot,
  syncPowershotBallMass,
  syncPowershotDrag,
  clearPowershotDrag,
} from "./src/powershot";
import { updateMatchClock } from "./src/matchClock";
import {
  ballDamping,
  penaltyShotClaimBlockMs,
  curveDecayTicks,
  slowdownEveryTicks,
  slideDurationMs,
} from "./src/settings";
import { injuredLevel, injuredKick, type InjuryLevel } from "./src/injury";
import { notePause, noteUnpause, clearPauseState } from "./src/pause";
import * as crypto from "node:crypto";
import config from "./config";

// Resilience net: in Node ≥15 a single unhandled promise rejection (or uncaught exception) crashes
// the process and drops every player. Log it with a stack and keep the room alive.
process.on("unhandledRejection", (reason: unknown) => {
  console.log(
    `${new Date().toISOString()} UNHANDLED_REJECTION`,
    (reason as { stack?: string })?.stack ?? reason,
  );
});
process.on("uncaughtException", (err: unknown) => {
  console.log(
    `${new Date().toISOString()} UNCAUGHT_EXCEPTION`,
    (err as { stack?: string })?.stack ?? err,
  );
});

export const version = "1.0.0";

export interface lastTouch {
  byPlayer: PlayerAugmented;
  x: number;
  y: number;
}

export interface previousTouch {
  byPlayer: PlayerAugmented;
  x: number;
  y: number;
}
export interface holdPlayer {
  // used to save player data in memory for each game to handle him returning to the game
  id: number;
  auth: string;
  name?: string; // for the reconnect match: auth can be null/blank, so we fall back to name
  team: TeamID;
  // Foul/card state captured when a player leaves mid-game, so a reconnect within the
  // SAME game restores their ACTUAL state — a clean leaver returns clean, a sent-off (red)
  // player stays sent off (anti-abuse).
  foulsMeter?: number;
  cardsAnnounced?: number;
  foulAccum?: number;
}

// A player's reconnect identity for holdPlayers: prefer a real (non-blank) Haxball auth, but
// fall back to name — players with a null/blank auth would otherwise miss the lookup and a
// red-carded player could return clean.
export const sameHoldIdentity = (
  h: { auth?: string; name?: string },
  p: { auth?: string; name?: string },
) =>
  (!!p.auth && h.auth === p.auth) ||
  (!!p.name && h.name === p.name);

export class PlayerAugmented {
  id: number;
  name: string;
  auth: string; // so that it doesn't disappear
  foulsMeter: number; // pending-card RATCHET: >= 1.5 => yellow pending, >= 2 => red pending. Only ever raised (see foul.ts), never decays.
  cardsAnnounced: number; // the foulsMeter level already SHOWN by announceCards (so a card is announced once).
  foulAccum: number; // persistent booking meter, 0 → redThreshold. Crossing yellowThreshold books a yellow, redThreshold a red. Decays over the match (decayFoulAccum); does NOT reset on a yellow.
  sliding: boolean;
  dashStartedAt: number; // when his current/last dash began (src/superpower.ts slide); 0 = none this match
  conn: string;
  activation: number;
  team: 0 | 1 | 2;
  slowdown: number;
  slowdownUntil: number;
  cooldownUntil: number;
  fouledAt: { x: number; y: number };
  fouledBy: string; // who made the latest foul on him — named when he claims it (superpower.ts)
  canCallFoulUntil: number;
  powershotActive: boolean;
  ballContactStart: number;
  slideUsed: boolean;
  heldThroughRestart: boolean; // X was already DOWN when a restart's ball was placed (out.ts throwRealBall): his kick can't take it until he lets go (rejectHeldKick). Cleared on release (superpower.ts).
  slidePlayedBall: boolean; // set true when this slide plays the ball — the rest of that slide can't foul (you played the ball first). Latched from a touch (handleBallTouch), a kick (onPlayerBallKick, whose range is wider than the touching radius), and checkFoul's own on-the-ball / struck-this-tick tests (src/foulGeometry.ts). Reset at each dash start (slide()).
  slidePrevVel: { x: number; y: number } | null; // the slider's velocity from the PREVIOUS tick. Haxball resolves a collision BEFORE onGameTick fires, so this tick's velocity is already post-impact (a head-on hit is slowed/reversed) — fouls are judged on this pre-contact sample instead. Seeded with the dash launch velocity in slide().
  avatarToken: number; // bumped on each timed/goal avatar set, so a stale auto-revert timer never clears a newer avatar (see setTimedAvatar)
  dashAvatarToken: number; // avatarToken value at the last 👟 dash-avatar set — transient dash clears only fire if still current (so they can't wipe a card/injury)
  dashIconUntil: number; // when the 👟 should be cleared (= the post-slide recovery end, i.e. when normal movement returns — NOT the full dash cooldown). Reverted by the per-tick clearExpiredDashIcons sweep.
  injuryAvatarToken: number; // avatarToken value at the last 🩹/🩼/🦽 injury-avatar set — applySlowdown clears only if still current
  injuryAvatar: string; // the current injury emoji (🩹/🩼/🦽) so a transient avatar (goal/card/dash) can REVERT to it while the player is still hurt, instead of clearing to blank. "" = no injury.
  injuryLevel: InjuryLevel | null; // the level of the current (or last) injury — src/injury.ts; read with injuryAvatar
  injuryName: string; // its real name, told on a dash
  injuryNoticeAt: number; // last time the dash attempt told him (rate limit, settings.injuryNoticeEveryMs)
  constructor(p: PlayerObject & Partial<PlayerAugmented>) {
    this.id = p.id;
    this.name = p.name;
    this.auth = p.auth;
    this.conn = p.conn;
    this.team = p.team;
    this.foulsMeter = p.foulsMeter || 0;
    this.cardsAnnounced = p.cardsAnnounced || 0;
    this.foulAccum = p.foulAccum || 0;
    this.activation = 0;
    this.sliding = false;
    this.dashStartedAt = 0;
    this.slowdown = p.slowdown || 0;
    this.slowdownUntil = p.slowdownUntil || 0;
    this.cooldownUntil = p.cooldownUntil || 0;
    this.canCallFoulUntil = 0;
    this.fouledAt = { x: 0, y: 0 };
    this.fouledBy = "";
    this.powershotActive = false;
    this.ballContactStart = 0;
    this.slideUsed = false;
    this.heldThroughRestart = false;
    this.slidePlayedBall = false;
    this.slidePrevVel = null;
    this.avatarToken = 0;
    this.dashAvatarToken = 0;
    this.dashIconUntil = 0;
    this.injuryAvatarToken = 0;
    this.injuryAvatar = "";
    this.injuryLevel = null;
    this.injuryName = "";
    this.injuryNoticeAt = 0;
  }
  get position() {
    return room.getPlayer(this.id).position;
  }
}

let gameId = 0;
export class Game {
  id: number;
  inPlay: boolean;
  animation: boolean;
  stopped: boolean; // set true in onGameStop so stale out-animations from this game self-cancel
  eventCounter: number;
  lastTouch: lastTouch | null;
  previousTouch: previousTouch | null;
  // The last change of possession: which team won the ball, and when (src/offside.ts handleLastTouch). Read by
  // src/foulContext.ts to tell a foul that stops a counterattack.
  possessionWon: { team: 1 | 2; at: number } | null;
  ballRotation: { x: number; y: number; power: number };
  // Ticks since the curve's last decay step (rotateBall, every curveDecayTicks in play). Set by the kick (applyRotation),
  // so every kick's curve decays on the same schedule — see rotateBall.ts.
  curveTick: number;
  positionsDuringPass: PlayerObject[];
  skipOffsideCheck: boolean;
  holdPlayers: holdPlayer[];
  rotateNextKick: boolean;
  // The ball disc currently carries the raised powershot invMass (someone holds a
  // charged powershot). Owned by syncPowershotBallMass / applyPowershot (src/powershot.ts).
  powershotBallBoosted: boolean;
  // True while a struck powershot is flying with the extra drag applied to the ball (see
  // powershot.dragDamping). Owned by applyPowershot / syncPowershotDrag / clearPowershotDrag.
  powershotDragActive: boolean;
  // The live corner/free kick. `takerId` is the first player to touch the ball after it's placed
  // (the taker); the marker is cleared the moment a second distinct player touches or any other
  // restart happens. A pending free kick can only be overridden by a PENALTY claim (superpower.ts).
  lastSetPiece: { type: "corner" | "freeKick"; team: 1 | 2; takerId: number | null } | null;
  ballPrev: { x: number; y: number; vx: number; vy: number } | null; // previous tick's ball state (incoming trajectory for the foul and powershot logic)
  cornerTakeEvent: number | null; // eventCounter of the last corner take: the next kick in that play is a rekick (applyRekick)
  kickBallVel: { x: number; y: number } | null; // the ball's velocity as the current kick handler rewrote it (setKickBallVel)
  // Match clock (managed by updateMatchClock in src/matchClock.ts):
  outOfPlaySec: number; // seconds the ball was out of play during regular time (→ added time)
  lastClockSec: number | null; // previous tick's getScores().time, to accumulate outOfPlaySec
  matchPhase: "regular" | "added" | "ending"; // regular time → added time → waiting for a break to end
  addedTimeSec: number; // computed once at the regular→added transition
  concluding: boolean; // set when the match is being wrapped up, to prevent double-conclude
  lastBallX: number | null; // previous ball x, for halfway-line-crossing detection in the ending phase
  // Match-end "last play" rule: the team about to take a pending throw-in / corner /
  // free kick / penalty (null for a goal kick or open play). If the ending phase hits
  // while a LOSING or DRAWING team has one pending, we let them play it out first.
  awaitingKickTeam: 1 | 2 | null;
  // WHO IS ENTITLED TO TAKE the pending restart, plus the ball's spot. Haxball's `kick`
  // collision flag is GLOBAL — any player in range can kick a disc that carries it — so
  // barriers and the invMass freeze only keep opponents away PHYSICALLY; nothing stopped the
  // team that put the ball out from kicking the restart themselves. rejectSetPieceKick
  // (src/out.ts, from onPlayerBallKick) uses this to put the ball back. Distinct from
  // awaitingKickTeam, which is the LAST-PLAY rule and is deliberately null for a goal kick.
  // Cleared when the restart is taken, at kickoff, and when a corner / free kick's countdown
  // expires (its force field drops, so play may resume normally).
  setPieceFor: { team: 1 | 2; x: number; y: number; warned?: boolean } | null;
  // Ending-phase grant state: "granted" = we let a losing/drawing team's pending set
  // piece be taken; "live" = they took it and the play is on (end at its next stoppage).
  finalPlayState: "none" | "granted" | "live";
  lastPlayPenalty: boolean; // a penalty was granted as the last play: no second one after it (matchClock.ts)
  // Penalty ball lock (src/out.ts lockPenaltyBall): non-null while a penalty ball is placed —
  // it holds the spot and marks the ball as made nearly immovable (heavy) + solid, so the taker
  // is stopped by it and can't shove it. onPlayerBallKick → unlockPenaltyBall ejects it (reading
  // the spot for the shot direction) and clears this.
  penaltyPin: { x: number; y: number } | null;
  // The in-match penalty's two protagonists (set in penalty(), cleared by unlockPenaltyBall). If either
  // leaves before the kick, the role passes to the nearest team-mate (out.ts coverPenaltyRole).
  penaltyRoles: { takerId: number | null; keeperId: number | null } | null;
  // A penalty has just been STRUCK and the shot hasn't resolved: until this moment (epoch ms) a foul
  // claim is HELD rather than acted on, so nothing can interrupt the shot (src/superpower.ts). Set in
  // onPlayerBallKick, cleared by the goal it produces.
  penaltyShotUntil: number;
  // Player ids currently showing a goal-scored avatar (⚽ scorer / 🅰️ assister / ❗ own-goaler),
  // set in onTeamGoal and cleared at the next kickoff (onPositionsReset).
  goalAvatarIds: number[];
  // The pending OUT-of-play restart, when one is being set up: a throw-in / corner / goal-kick.
  // Used by the foul-claim override (superpower.ts) to know a correctly-called foul may CANCEL
  // this restart — as opposed to a post-goal kickoff (never cancellable). Cleared on kick
  // (handleBallInPlay), at kickoff (onPositionsReset), and when a foul free kick / penalty
  // supersedes it.
  outSetPiece: "throwIn" | "corner" | "goalKick" | null;

  constructor() {
    gameId += 1;
    this.id = gameId;
    this.eventCounter = 0; // to debounce some events
    this.inPlay = true;
    this.lastTouch = null;
    this.previousTouch = null;
    this.possessionWon = null;
    this.animation = false;
    this.stopped = false;
    this.ballRotation = { x: 0, y: 0, power: 0 };
    this.curveTick = 0;
    this.positionsDuringPass = [];
    this.skipOffsideCheck = false;
    this.holdPlayers = players.map((p) => ({ id: p.id, auth: p.auth, name: p.name, team: p.team }));
    this.rotateNextKick = false;
    this.powershotBallBoosted = false;
    this.powershotDragActive = false;
    this.lastSetPiece = null;
    this.ballPrev = null;
    this.cornerTakeEvent = null;
    this.kickBallVel = null;
    this.outOfPlaySec = 0;
    this.lastClockSec = null;
    this.matchPhase = "regular";
    this.addedTimeSec = 0;
    this.concluding = false;
    this.lastBallX = null;
    this.awaitingKickTeam = null;
    this.setPieceFor = null;
    this.finalPlayState = "none";
    this.lastPlayPenalty = false;
    this.penaltyPin = null;
    this.penaltyRoles = null;
    this.penaltyShotUntil = 0;
    this.goalAvatarIds = [];
    this.outSetPiece = null;
  }
  rotateBall() {
    rotateBall(this);
  }
  // Snapshot the ball state at the end of each tick so the next tick can read the
  // pre-collision (incoming) trajectory.
  captureBallState() {
    const b = room.getDiscProperties(0);
    const v = this.kickBallVelocity(); // a kick's rewrite still queued counts already (kickBallVelocity)
    if (b && v) {
      this.ballPrev = { x: b.x, y: b.y, vx: v.x, vy: v.y };
    }
  }
  // The ball's velocity around a kick. haxball.js defers every room.set* call to a microtask (a resolved promise), so it
  // lands only after the engine is done stepping — the kick's step, and onGameTick of that frame too. Until then a
  // read still sees the ENGINE's kick, and two writes from the same handler mean the later one, computed from that
  // stale read, silently replaces the earlier. So a rewrite of the ball during a kick goes through setKickBallVel,
  // and reads that care through kickBallVelocity: our velocity while it is still queued, the live one after.
  kickBallVelocity(): { x: number; y: number } | null {
    if (this.kickBallVel) return { ...this.kickBallVel };
    const b = room.getDiscProperties(0);
    return b ? { x: b.xspeed, y: b.yspeed } : null;
  }
  setKickBallVel(v: { x: number; y: number }) {
    const mine = { ...v };
    this.kickBallVel = mine;
    room.setDiscProperties(0, { xspeed: v.x, yspeed: v.y });
    // Queued after the library's own microtask for the write above, so this runs right once it has landed.
    queueMicrotask(() => {
      if (this.kickBallVel === mine) this.kickBallVel = null;
    });
  }
  handleBallTouch() {
    const ball = room.getDiscProperties(0);
    if (!ball) {
      return;
    }
    for (const p of room.getPlayerList()) {
      const prop = room.getPlayerDiscProperties(p.id);
      if (!prop) {
        continue;
      }
      const dist = Math.sqrt((prop.x - ball.x) ** 2 + (prop.y - ball.y) ** 2);
      const contactDist = prop.radius + ball.radius;
      const isTouching = dist < contactDist + 0.1;
      if (isTouching) {
        const pAug = toAug(p);
        if (pAug.sliding) pAug.slidePlayedBall = true; // played the ball this slide → rest of the slide can't foul (checkFoul)
        clearPowershotDrag(this); // someone's playing the ball now — the struck shot is over
        pAug.sliding = false;
        handleLastTouch(this, pAug);
        updatePowershot(this, pAug, dist, contactDist);
      } else if (p.team != 0) {
        // Not touching, but still pass the distance so a charge within the grace
        // zone survives instead of cancelling on the first gap.
        updatePowershot(this, toAug(p), dist, contactDist);
      }
    }
  }
  handleBallOutOfBounds() {
    handleBallOutOfBounds(this);
  }
  handleBallInPlay() {
    handleBallInPlay(this);
  }
  checkAllX() {
    checkAllX(this);
  }
  checkFoul() {
    checkFoul();
  }
  applySlowdown() {
    applySlowdown();
  }
}

export let players: PlayerAugmented[] = [];
// Inside a dash right now: within slideDurationMs of its start (src/superpower.ts slide), WHATEVER his speed — the end
// of a dash, slowed down to a normal run, is still the dash that gave him the reach. Unlike `sliding`, which the first
// ball contact clears, this stays true for the whole dash.
export const inDash = (p: { dashStartedAt?: number }): boolean => !!p.dashStartedAt && Date.now() - p.dashStartedAt <= slideDurationMs;
export let toAug = (p: PlayerObject) => {
  const found = players.find((pp) => pp.id == p.id);
  if (!found) {
    throw new Error(
      `toAug: player id ${p.id} ("${p.name}") not in players[${players.length}] — left/joined mid-op`,
    );
  }
  return found;
};
export let room: RoomObject;
export let game: Game | null;

// Spawn a lone player next to the ball at centre instead of behind their goal. Applied as a
// one-shot on a game tick (not synchronously at join), because Haxball's setPlayerTeam teleports
// the player to the kickoff spot on the next frame — which would override an immediate reposition.
let centerLonePending = false;
const centerLoneNow = () => {
  centerLonePending = false;
  if (!game) return;
  const onPitch = room
    .getPlayerList()
    .filter((p) => p.team === 1 || p.team === 2);
  if (onPitch.length !== 1) return; // only when a single player is on the pitch
  const p = onPitch[0];
  const ball = room.getBallPosition();
  const dir = p.team === 1 ? -1 : 1; // just behind the ball, on their own side
  room.setPlayerDiscProperties(p.id, {
    x: (ball?.x ?? 0) + dir * 40,
    y: ball?.y ?? 0,
    xspeed: 0,
    yspeed: 0,
  });
};
// The injury (🩹/🩼/🦽) is the "base" avatar: a transient one (goal/card/dash) OVERLAYS it and,
// when it clears, reverts HERE instead of blanking — so an injured player keeps their injury
// icon after a kickoff, a dash, or a booked-card revert. Re-owns the injury token so its own
// eventual expiry clear (applySlowdown) still matches. No injury ⇒ clear to blank.
export const revertToBaseAvatar = (p: PlayerAugmented) => {
  if (p.injuryAvatar && p.slowdown && Date.now() < p.slowdownUntil) {
    p.injuryAvatarToken = ++p.avatarToken;
    room.setPlayerAvatar(p.id, p.injuryAvatar);
  } else {
    room.setPlayerAvatar(p.id, null);
  }
};
// Set an avatar and auto-revert it after `ms`, UNLESS a newer timed/goal avatar replaced it
// meanwhile. Each set bumps the player's avatarToken and the revert only fires if the token
// still matches — so a later avatar (another card, a goal ⚽) isn't wiped early. Reverts to the
// base (injury) avatar, not blank. Used for the yellow-card avatar.
export const setTimedAvatar = (p: PlayerAugmented, avatar: string, ms: number) => {
  room.setPlayerAvatar(p.id, avatar);
  const token = ++p.avatarToken;
  setTimeout(() => {
    if (p.avatarToken === token) revertToBaseAvatar(p);
  }, ms);
};

// Goal-scored avatar (⚽ scorer / 🅰️ assister / ❗ own-goaler): set right after the goal and
// cleared at the next kickoff (onPositionsReset clears game.goalAvatarIds). Bumps avatarToken
// so a stale card timer can't wipe it, and records the id so kickoff clears exactly these.
const setGoalAvatar = (g: Game, pid: number | null | undefined, emoji: string) => {
  if (pid == null) return;
  const pa = players.find((x) => x.id === pid);
  if (!pa) return;
  pa.avatarToken++;
  room.setPlayerAvatar(pid, emoji);
  g.goalAvatarIds.push(pid);
};

export let adminPass: string = crypto.randomBytes(6).toString("hex");

// The Haxball token is kept OUT of the tracked config: it's read from token.txt (one line,
// gitignored), falling back to the HAXBALL_TOKEN env var.
const readToken = (): string => {
  let token = "";
  try {
    token = fs.readFileSync("./token.txt", "utf8").trim();
  } catch (e) {
    // missing — fall through to the env var
  }
  if (!token) token = (process.env.HAXBALL_TOKEN ?? "").trim();
  if (!token) {
    console.log(
      `[TOKEN] Falta el token. Pegá el token de https://www.haxball.com/headlesstoken en "token.txt" (una sola línea) o exportá HAXBALL_TOKEN.`,
    );
    process.exit(1);
  }
  return token;
};

// Put a joining player in the players list, restoring the foul/card state they left with if
// they reconnect into the SAME game: a clean leaver comes back clean, a sent-off one stays out.
const initPlayer = (p: PlayerObject) => {
  let newPlayer = new PlayerAugmented(p);
  if (game) {
    const found = game.holdPlayers.find((pp) => sameHoldIdentity(pp, p));
    if (found) {
      newPlayer = new PlayerAugmented({
        ...p,
        foulsMeter: found.foulsMeter ?? 0,
        cardsAnnounced: found.cardsAnnounced ?? 0,
        foulAccum: found.foulAccum ?? 0,
      });
      found.id = p.id;
    } else {
      game.holdPlayers.push({ id: p.id, auth: p.auth, name: p.name, team: 0 });
    }
  }
  players.push(newPlayer);
};

export const loadStadium = () => {
  const rsStadium = fs.readFileSync("./maps/rs5.hbs", {
    encoding: "utf8",
    flag: "r",
  });
  room.setCustomStadium(rsStadium);
};

const roomBuilder = async () => {
  const HBInit = await HaxballJS();
  room = HBInit({
    roomName: config.roomName,
    maxPlayers: config.maxPlayers,
    public: config.public,
    password: config.password || undefined,
    geo: config.geo,
    token: readToken(),
    noPlayer: true,
  });
  loadStadium();
  // The match clock is managed in code (src/matchClock.ts) — regular time + added time. Disable
  // Haxball's built-in time/score limits so it never auto-ends or goes to golden-goal overtime.
  room.setTimeLimit(0);
  room.setScoreLimit(0);

  let i = 0;
  let slowdownTick = 0; // applySlowdown's own cadence (slowdownEveryTicks)

  room.onTeamGoal = (team) => {
    if (!game) return;
    game.inPlay = false;
    game.animation = true;
    game.ballRotation.power = 0;
    game.positionsDuringPass = [];
    players.forEach((p) => (p.canCallFoulUntil = 0));
    game.eventCounter += 1;
    game.penaltyShotUntil = 0; // a goal resolves the shot: claims are live again
    // A goal is a stoppage: show any card a foul earned during open play (announceCards
    // otherwise only fires on a ball-out or a claimed foul's free kick).
    announceCards(game);
    const lastP = game.lastTouch?.byPlayer ?? null;
    const prevP = game.previousTouch?.byPlayer ?? null;
    const ownGoal = !!lastP && lastP.team !== team;
    // A DIRECT corner or free-kick goal (the scorer is still the taker) has no assist: the taker's "touch before"
    // is from before the restart. Read before the marker is cleared.
    const sp = game.lastSetPiece;
    const directSetPieceGoal = !ownGoal && !!sp && sp.team === team && sp.takerId === lastP?.id;
    game.lastSetPiece = null;
    if (!lastP) return;
    // Goal-scored avatars, shown until the next kickoff (cleared in onPositionsReset):
    // ⚽ for the scorer, 🅰️ for the assister, ❗ for an own-goaler.
    if (ownGoal) {
      sendMessage(`⚽ Gol en contra de ${lastP.name}.`);
      setGoalAvatar(game, lastP.id, "❗");
    } else {
      const assisted = !directSetPieceGoal && !!prevP && prevP.id !== lastP.id && prevP.team === team;
      sendMessage(`⚽ ¡Gol de ${lastP.name}!${assisted ? ` Asistencia de ${prevP!.name}.` : ""}`);
      setGoalAvatar(game, lastP.id, "⚽");
      if (assisted) setGoalAvatar(game, prevP!.id, "🅰️");
    }
  };

  room.onGameTick = () => {
    if (!game) {
      return;
    }
    try {
      i++;
      if (centerLonePending) centerLoneNow();
      // Foul detection runs EVERY tick (not in the 7-tick batch): a slide moves at
      // ~3.4× speed and crosses a victim's overlap zone in ~2-3 ticks, so sampling only
      // every 7 ticks missed fast dash-throughs ("dashed but not fouled"). It runs BEFORE
      // handleBallTouch so a slider that hasn't played the ball is still `sliding` when a
      // player-first collision is evaluated; handleBallTouch then clears `sliding` / sets
      // slidePlayedBall on a genuine ball touch. handleSlide clears `sliding` on a foul.
      game.checkFoul();
      game.handleBallTouch();
      syncPowershotBallMass(game); // same tick as charge transitions (handleBallTouch)
      syncPowershotDrag(game); // end a struck powershot's extra drag once the shot is spent
      // The curve decays on its OWN counter, restarted by each kick (applyRotation), not on the 7-tick batch below:
      // on the batch, the full-strength curve lasted 1–7 ticks depending on when in the cycle the kick fell, so the
      // same kick bent up to ±13% differently.
      if (game.inPlay && ++game.curveTick >= curveDecayTicks) {
        game.curveTick = 0;
        game.rotateBall();
      }
      // Every slowdownEveryTicks, not the 7-tick batch: the brake is −speed × slowdown, and a 7-tick-old speed pushed a
      // slowed player who turned around for up to 6 ticks the way he was now going.
      if (++slowdownTick >= slowdownEveryTicks) {
        slowdownTick = 0;
        game.applySlowdown();
      }
      if (i > 6) {
        if (game.inPlay) {
          game.handleBallOutOfBounds();
        } else {
          game.handleBallInPlay();
        }
        decayFoulAccum(); // bleed off booking accumulation over the match
        clearExpiredDashIcons(); // revert the 👟 once the post-slide recovery ends (normal movement returns)
        game.checkAllX();
        i = 0;
      }
      game.captureBallState(); // after touch handling; becomes next tick's "incoming"
      updateMatchClock(game); // last, since it may end the match
    } catch (e) {
      console.log("Error:", e);
    }
  };

  room.onPlayerJoin = (p) => {
    initPlayer(p);
    room.setPlayerAvatar(p.id, null);
    // The credit below is required by the license (LICENSE, condition 2) — keep it in any version you host.
    sendMessage(
      `👋 Bienvenido, ${p.name}. Reglamento RS 6v6 de HaxGOL — github.com/EmilioVL/rs6v6-haxgol · !help para ver los comandos.`,
      p,
    );
    // A practice room needs somebody to move teams and start matches: with autoAdmin on, a
    // player joining a room with no admin in it gets admin.
    if (config.autoAdmin && !room.getPlayerList().some((pp) => pp.admin)) {
      room.setPlayerAdmin(p.id, true);
    }
    if (room.getPlayerList().length === 1) {
      centerLonePending = true;
    }
  };

  room.onPlayerLeave = (p) => {
    const leaver = players.find((pp) => pp.id === p.id);
    // A card still to be shown is shown NOW (foul.ts showCardsOnExit).
    if (leaver) showCardsOnExit(game, leaver, true);
    // Remember this player's foul/card state so a reconnect in the same game restores
    // it (a clean leaver returns clean; a red-carded one stays out — see initPlayer).
    if (game && leaver) {
      const hold = game.holdPlayers.find((h) => sameHoldIdentity(h, p));
      if (hold) {
        hold.foulsMeter = leaver.foulsMeter;
        hold.cardsAnnounced = leaver.cardsAnnounced;
        hold.foulAccum = leaver.foulAccum;
      }
      // The penalty taker or keeper left before the kick: the nearest team-mate takes the role.
      if (leaver.team === 1 || leaver.team === 2) coverPenaltyRole(game, leaver.id, leaver.team);
    }
    players = players.filter((pp) => p.id != pp.id);
    if (config.autoAdmin && players.length > 0 && !room.getPlayerList().some((pp) => pp.admin && pp.id !== p.id)) {
      room.setPlayerAdmin(players[0].id, true);
    }
  };

  room.onPlayerChat = (p, msg) => {
    if (isCommand(msg)) {
      handleCommand(toAug(p), msg);
      return false;
    }
    return true;
  };

  room.onGameStart = (_) => {
    players.forEach((p) => {
      p.foulsMeter = 0;
      p.cardsAnnounced = 0;
      p.foulAccum = 0;
      p.activation = 0;
      p.sliding = false;
      p.dashStartedAt = 0;
      p.slowdown = 0;
      p.slowdownUntil = 0;
      p.cooldownUntil = 0;
      p.canCallFoulUntil = 0;
      p.powershotActive = false;
      p.ballContactStart = 0;
      p.slideUsed = false;
      p.heldThroughRestart = false;
      p.dashIconUntil = 0;
      p.injuryAvatar = "";
    });
    // A pause cannot outlive the match it was made in (src/pause.ts).
    clearPauseState();
    game = new Game();
    clearThrowInBlocks();
    // A match ending mid-flight (while a powershot was travelling) nulls the Game that owned
    // powershotDragActive, so nothing would restore the ball's damping and the NEXT match would
    // silently run on the draggy value. The disc survives matches; reset it here.
    room.setDiscProperties(0, { damping: ballDamping });
    room.getPlayerList().forEach((p) => room.setPlayerAvatar(p.id, null));
    if (
      room.getPlayerList().filter((p) => p.team === 1 || p.team === 2).length ===
      1
    ) {
      centerLonePending = true;
    }
  };

  room.onPositionsReset = () => {
    clearThrowInBlocks();
    if (game) {
      game.animation = false;
      room.setDiscProperties(0, {
        xspeed: 0,
        yspeed: 0,
        xgravity: 0,
        ygravity: 0,
      }); // without this, there was one tick where the ball's gravity was applied, and the ball has moved after positions reset.
      game.ballRotation = { x: 0, y: 0, power: 0 };
      game.awaitingKickTeam = null; // kickoff — no pending set piece
      game.setPieceFor = null; // ...so nobody is "entitled" any more: a kickoff is kickable normally
      game.outSetPiece = null; // a kickoff is NOT a cancellable out-of-play restart
      // The goal-scored avatars (⚽/🅰️/❗) belong to the goal just celebrated — clear them
      // now that the new kickoff is set. A still-injured scorer/assister reverts to their
      // injury icon (🩹/🩼/🦽) rather than blank, so the injury holds through the kickoff.
      game.goalAvatarIds.forEach((id) => {
        const pa = players.find((x) => x.id === id);
        if (pa) revertToBaseAvatar(pa);
        else room.setPlayerAvatar(id, null);
      });
      game.goalAvatarIds = [];
    }
  };

  room.onGameStop = (_) => {
    clearPauseState(); // see onGameStart — a pause never outlives its match
    if (game) {
      game.stopped = true; // cancel any in-flight out-animations from this game
      game = null;
    }
  };

  // Who paused? Haxball passes the player when a HUMAN clicked pause, and null when the script
  // did it. The out-of-play sequence pulses pause/unpause to force a client re-sync, and it has
  // sleep windows before that pulse — so without this, an admin pausing while the ball is going
  // out would have their pause lifted a moment later by the script. See src/pause.ts.
  room.onGamePause = (byPlayer: { name: string } | null) => {
    notePause(byPlayer ?? null);
  };
  room.onGameUnpause = (byPlayer: { name: string } | null) => {
    noteUnpause(byPlayer ?? null);
  };

  room.onPlayerTeamChange = (p) => {
    toAug(p).team = p.team;
  };

  room.onPlayerBallKick = (p) => {
    if (game) game.kickBallVel = null; // a new kick: nothing of ours rewrote the ball yet (Game.kickBallVelocity)
    // FIRST: a pending throw-in / corner / goal kick / free kick belongs to ONE team, and
    // Haxball's kick flag is global — so the side that conceded it could kick the restart
    // themselves (they're standing right where the ball is placed). Put the ball back and drop
    // the kick entirely: nothing below should treat a rejected kick as having played the ball.
    if (game && rejectSetPieceKick(game, p)) return;
    // ...and nobody takes a restart with a kick button he was ALREADY holding when the ball was placed
    // (a dash at the ball, a held X): he has to let go and press again. Same team included.
    if (game && rejectHeldKick(game, p)) return;
    // Was this the taking of an in-match penalty? The pen ball is locked (penaltyPin) until the
    // taker's kick ejects it — capture it BEFORE unlockPenaltyBall clears the pin.
    const wasPenalty = !!game?.penaltyPin;
    // The taker kicked a locked (heavy) penalty ball → eject it manually from the kicker so
    // it flies (a kick barely moves a heavy ball). No-op when nothing is locked.
    if (game) unlockPenaltyBall(game, p);
    if (game) {
      const pp = toAug(p);
      // Kicking the ball is unambiguous evidence of having played it, so it exempts the rest of a
      // dash exactly like a touch does (src/foul.ts checkFoul). handleBallTouch alone could miss
      // this: Haxball's kicking range is wider than the discs' touching radius, so a dash that
      // kicks the ball away and then collides with an opponent had no touch recorded at all and
      // read as a clean man-first foul. Set unconditionally — `slide()` resets the flag at the
      // start of every dash, so a kick made while not dashing has nothing to leak into.
      pp.slidePlayedBall = true;
      if (wasPenalty && (p.team === 1 || p.team === 2)) {
        // The shot is on its way: foul claims are held until it resolves, so a claim can't stop
        // the ball mid-flight and turn the penalty into a free kick (src/superpower.ts).
        game.penaltyShotUntil = Date.now() + penaltyShotClaimBlockMs;
      }
      // The set-piece "quicker ball" (corner/goal kick/free kick): applyRotation clears the flag, so read it here.
      const quickBall = !!game.rotateNextKick;
      // Rekick: this kick re-kicks a CORNER when the kick before it, in the same play (no restart since, which is
      // what eventCounter counts), took one. A corner not yet taken has lastSetPiece without a taker, or with this
      // kicker if he touched it first (handleLastTouch, which runs below).
      const sp = game.lastSetPiece;
      const cornerTake = quickBall && sp?.type === "corner" && (sp.takerId === null || sp.takerId === pp.id);
      const rekickCorner = game.cornerTakeEvent === game.eventCounter;
      game.cornerTakeEvent = cornerTake ? game.eventCounter : null;
      applyPowershot(game, pp);
      if (wasPenalty) {
        // An in-match penalty is a STRAIGHT shot: unlockPenaltyBall already ejected it at a fixed
        // speed along the taker's approach, with zero gravity. The curve would come from the taker's
        // velocity, sqrt-scaled and ×11 on this set-piece ball — so even the leftover drift of a
        // "standing still" taker bent the shot in a direction nobody chose. No dash-shot boost
        // either, for the same reason. Clear the quick-ball flag here, since applyRotation (which
        // normally does) doesn't run.
        game.rotateNextKick = false;
        game.ballRotation = { x: 0, y: 0, power: 0 };
      } else {
        applyRotation(game, p);
        // Rekick: a dash kick leaves along the kick line without losing speed to a ball that came against it
        // (src/rekick.ts) instead of the engine's plain sum; the first kick on a corner does too, but only on a ball
        // faster than the kick, ramped in and scaled down (a dash kick on a corner ball takes the dash version).
        // Other kicks are untouched, so a first-time touch back still kills a pass. Before the dash shot, which then
        // finds the ball already on the kick line.
        if (inDash(pp)) applyRekick(game, pp, false);
        else if (rekickCorner) applyRekick(game, pp, true);
        // Dash shot: excess speed over a normal run transfers to the shot (power + curve).
        // Must run after applyRotation (fresh ballRotation, ball carries the kick impulse).
        // quickBall = the first kick of a corner, goal kick or free kick: a dash there gains pace at any angle.
        applyDashShot(game, pp, quickBall);
        // Injured: a weaker kick, by the injury's level — the push of this kick (on top of what the ball carried,
        // ballPrev) cut to the level's share (src/injury.ts injuredKick). Last, so it cuts the final kick.
        const hurt = injuredLevel(pp);
        const kicked = hurt ? game.kickBallVelocity() : null;
        if (hurt && kicked) game.setKickBallVel(injuredKick(hurt, { x: game.ballPrev?.vx ?? 0, y: game.ballPrev?.vy ?? 0 }, kicked));
      }
      handleLastTouch(game, pp);
      if (pp.activation > 20) {
        pp.activation = 0;
        // Clear the dash 👟 avatar on the kick — but ONLY if it's still the current avatar.
        // A card (🟨) or injury (🩹/🩼/🦽) set afterwards bumps avatarToken past dashAvatarToken,
        // so this doesn't wipe a live card.
        if (pp.avatarToken === pp.dashAvatarToken) {
          room.setPlayerAvatar(p.id, null);
        }
      }
    }
  };

  room.onRoomLink = (url) => {
    console.log(`Room link: ${url}`);
    console.log(`Admin password (!admin <password>): ${adminPass}`);
  };
};

roomBuilder();
