import { room, Game, PlayerAugmented, players } from "../index";
import { sendReminder } from "./message";
import { powershot, defaults, ballDamping } from "./settings";
import { injuredLevel } from "./injury";

// Short private reminders for the powershot mechanic (sendReminder: no sender prefix), so they
// stay a small, personal nudge.
const chargePhrases = [
  "🔋 Cañón cargado — soltá para reventarla.",
  "🔋 Powershot listo. Pateá para el bombazo.",
  "🔋 Tenés la bomba cargada.",
];
const lostPhrases = [
  "🪫 Se enfrió el cañón. Volvé a apoyarte en la pelota.",
  "🪫 Perdiste la carga del powershot.",
  "🪫 Se te escapó la bomba.",
];
const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)];

// Tracks ball contact for one on-field player and charges a powershot once the
// contact threshold is reached. Called every tick with the current centre-to-
// centre ball distance and the touching threshold (`contactDist` = ball+player
// radii). R18/note 3: the charge breaks only once the ball drifts beyond a small
// grace (`breakDistance`), not the instant contact is lost — a slightly spaced
// ball keeps the charge alive. R18/note 4: charge/lost feedback is private to the
// charging player (the release call in onPlayerBallKick stays public).
// While anyone is charged the ball runs LIGHT (raised invMass) so the next kick
// launches it harder — see syncPowershotBallMass below for the how and why.
export const updatePowershot = (
  game: Game,
  p: PlayerAugmented,
  dist: number,
  contactDist: number,
) => {
  const touching = dist <= contactDist + 0.1;
  const broken = dist > contactDist + powershot.breakDistance;
  // Injured (2026-12-09): no powershot charges, and one already charged is lost when he gets hurt.
  if (injuredLevel(p)) {
    if (p.powershotActive) sendReminder("🩼 Lesionado no cargás el cañón: se perdió la carga.", p);
    p.powershotActive = false;
    p.ballContactStart = 0;
    return;
  }
  if (!game.inPlay || broken) {
    if (p.powershotActive) {
      sendReminder(pick(lostPhrases), p);
    }
    p.powershotActive = false;
    p.ballContactStart = 0;
    return;
  }
  if (!touching) {
    return; // grace zone: neither advance the charge nor cancel it
  }
  if (!p.ballContactStart) {
    p.ballContactStart = Date.now();
  } else if (
    !p.powershotActive &&
    Date.now() - p.ballContactStart >= powershot.chargeTime
  ) {
    p.powershotActive = true;
    sendReminder(pick(chargePhrases), p);
  }
};

// Keeps the ball's invMass in sync with the charge state. Called every tick from
// onGameTick, right after handleBallTouch (where charges change). While ANY on-field
// player holds a charged powershot the ball is made lighter (invMass × invMassFactor):
// the engine's own kick then launches it harder, and because invMass is synced disc
// state the kicker's client PREDICTS the boosted launch — this replaced the post-kick
// ×1.6 velocity rewrite, whose ~1-ping-late server correction made every powershot
// visibly start slow and then speed up mid-flight. Normal mass is restored the moment
// no charge remains (kick, drift, dead ball, leaver — all in this one place).
// Penalty guard: lockPenaltyBall's near-immovable ball must never be clobbered, so
// while game.penaltyPin is set the restore only drops the flag (the penalty machinery
// always writes the ball's mass explicitly afterwards).
export const syncPowershotBallMass = (game: Game) => {
  const anyCharged = game.inPlay && players.some((pl) => pl.powershotActive);
  if (anyCharged === game.powershotBallBoosted) return;
  if (!anyCharged && game.penaltyPin) {
    game.powershotBallBoosted = false;
    return;
  }
  game.powershotBallBoosted = anyCharged;
  room.setDiscProperties(0, {
    invMass: anyCharged
      ? defaults.ballInvMass * powershot.invMassFactor
      : defaults.ballInvMass,
  });
};

// Consumes the powershot on the kick. For the player who EARNED the charge the boost already
// happened inside the engine — the ball was light (see syncPowershotBallMass), so their kick
// launched it harder natively and there is nothing to write to its velocity. We only settle
// state: restore normal mass immediately (the boost is one-kick) and clear ALL active charges,
// since the ball departs on any kick.
//
// Restore the ball's normal damping once a struck powershot is done. Idempotent and safe to call
// from anywhere (touch, out of play, kickoff) — it only writes on the transition.
export const clearPowershotDrag = (game: Game) => {
  if (!game.powershotDragActive) return;
  game.powershotDragActive = false;
  room.setDiscProperties(0, { damping: ballDamping });
};

// Per-tick sweep that ends the powershot drag when the shot is spent — the ball has decayed to a
// normal pace, or it's no longer in play (goal, out, set piece). Self-healing: a single missed
// event can't strand the ball on the draggy damping, which would quietly slow the whole match.
// (Touch-driven clearing lives in handleBallTouch, so a received shot plays normally at once.)
export const syncPowershotDrag = (game: Game) => {
  if (!game.powershotDragActive) return;
  const b = room.getDiscProperties(0);
  if (!b) return;
  if (!game.inPlay || Math.hypot(b.xspeed, b.yspeed) <= powershot.dragEndSpeed) {
    clearPowershotDrag(game);
  }
};

// The boost lives on the BALL (a light ball launches harder for whoever kicks it), so an
// uncharged player who nips in and kicks a charged ball would steal the bomba. Undo it for them:
// the engine's kick adds velocity proportional to the ball's invMass, so the ADDED component was
// scaled by invMassFactor — divide just that part back out, leaving the ball's prior motion
// intact:  v = v_before + (v_after − v_before) / invMassFactor.
// `v_before` comes from ballPrev (captured at the end of the previous tick, so it's one tick
// stale — a ~1% error on the pre-kick component only; the impulse term, which dominates, is
// exact). With no ballPrev we treat the ball as having been at rest, which is the usual case for
// a kick anyway. Only the thief eats the post-kick rewrite's slight ping-lag artifact — a legit
// powershot still launches natively, with the kicker's client predicting it correctly.
const undoUnearnedBoost = (game: Game) => {
  const b = game.kickBallVelocity();
  if (!b) return;
  const vx0 = game.ballPrev?.vx ?? 0;
  const vy0 = game.ballPrev?.vy ?? 0;
  // Through Game.setKickBallVel, so the rekick and dash shot that run next build on it instead of on the engine's kick.
  game.setKickBallVel({
    x: vx0 + (b.x - vx0) / powershot.invMassFactor,
    y: vy0 + (b.y - vy0) / powershot.invMassFactor,
  });
};

export const applyPowershot = (game: Game, p: PlayerAugmented) => {
  if (game.powershotBallBoosted) {
    // Did the player who ACTUALLY kicked it earn the charge? If not, the ball was light for
    // someone else and the engine has already launched it harder — take that back.
    const earned = p.powershotActive;
    game.powershotBallBoosted = false;
    // Restore normal mass (the boost is one-kick). An EARNED bomba keeps its full launch speed
    // but flies on the tighter `dragDamping`, so it decays like a struck shot instead of sailing
    // the pitch — the punch stays, the range doesn't.
    room.setDiscProperties(0, {
      invMass: defaults.ballInvMass,
      ...(earned ? { damping: powershot.dragDamping } : {}),
    });
    if (earned) {
      game.powershotDragActive = true;
    } else {
      undoUnearnedBoost(game);
    }
    for (const pl of players) {
      if (pl.powershotActive) {
        pl.powershotActive = false;
        pl.ballContactStart = 0;
      }
    }
    return;
  }
  // Edge: charge completed on the very tick of the kick, before the mass was raised —
  // no boost happened, just drop the kicker's charge state.
  if (p.powershotActive) {
    p.powershotActive = false;
    p.ballContactStart = 0;
  }
  // The release line (bomba vs centro) is voiced by onPlayerBallKick, which has
  // the post-kick ball trajectory needed to tell a cross from a shot.
};
