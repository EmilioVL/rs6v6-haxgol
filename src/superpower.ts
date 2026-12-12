import { toAug, room, players, PlayerAugmented, Game, revertToBaseAvatar, inDash } from "../index";
import { sendMessage, sendReminder } from "./message";
import { freeKick, penalty } from "./out";
import { handleLastTouch } from "./offside";
import {
  defaults,
  slideChargeThreshold,
  injuryNoticeEveryMs,
  slideSpeedMultiplier,
  slideMinSpeed,
  slideDurationMs,
  dashShotEnabled,
  dashShotBaseSpeed,
  dashShotPowerFactor,
  dashShotSpinFactor,
  dashShotAgainstFactor,
  foulClaimActivation,
  rekickEnabled,
  rekickOpposedTax,
  rekickCornerRamp,
  rekickCornerPower,
} from "./settings";
import { rekickVelocity, cornerRekickVelocity } from "./rekick";
import { sleep } from "./utils";
import { isPenalty } from "./foul";
import { currentInjury } from "./injury";

// A box foul turned into a penalty: by the victim's claim (below), or by the referee himself on the last play
// (matchClock.ts, after time up). The claim window closes so it can't be claimed twice.
export const awardPenalty = (game: Game, pp: PlayerAugmented) => {
  penalty(game, pp.team, { ...pp.fouledAt });
  pp.activation = 0;
  pp.canCallFoulUntil = 0;
};

export const checkAllX = (game: Game) => {
  players
    .filter((p) => p.team != 0)
    .forEach((pp) => {
      const props = room.getPlayerDiscProperties(pp.id);
      if (!props) {
        return;
      }
      // When X is PRESSED
      if (props.damping == defaults.kickingDamping) {
        pp.activation+=6;
        // A foul can be claimed even if it happened outside the pitch (e.g. a
        // keeper fouled inside their own goal); freeKick/penalty clamp the spot
        // back inside the field, so the ball is never placed behind the goal line.
        if (
          new Date().getTime() < pp.canCallFoulUntil &&
          pp.activation > foulClaimActivation
        ) {
          // A PENALTY IS IN FLIGHT (game.penaltyShotUntil, set when the taker struck it). A claim here
          // used to stop the ball mid-shot and place a free kick instead — the penalty simply gone.
          // The claim is only HELD, not dropped: keep X down and it fires as soon as the shot resolves
          // (a goal clears the window) or the window runs out, while canCallFoulUntil still allows it.
          if (game.penaltyShotUntil > Date.now()) {
            return;
          }
          // A correctly-called foul stands even if the ball went out: it CANCELS a pending
          // throw-in / corner / goal-kick (game.outSetPiece), but never a penalty in progress,
          // nor a post-goal kickoff. A pending free kick is only overridden by a PENALTY claim.
          if (!game.inPlay) {
            if (game.penaltyPin) {
              return;
            }
            const pendingFreeKick = game.lastSetPiece?.type === "freeKick";
            const canOverride = !!game.outSetPiece || (pendingFreeKick && isPenalty(pp));
            if (!canOverride) {
              return;
            }
            game.animation = false; // drop the set-piece animation guard so the awarded ball goes live
          }
          sendMessage(pp.fouledBy ? `${pp.name} reclamó la falta de ${pp.fouledBy}.` : `${pp.name} reclamó la falta.`);
          if (isPenalty(pp)) {
            awardPenalty(game, pp);
            return;
          }
          freeKick(game, pp.team, pp.fouledAt);
          pp.activation = 0;
          pp.canCallFoulUntil = 0;
          return;
        }
        if (pp.slowdown && new Date().getTime() > pp.canCallFoulUntil) {
          // INJURED and holding X to dash (2026-12-05): tell him which injury and how long is left — once per hold and
          // at most every injuryNoticeEveryMs, so a held or mashed X doesn't flood his chat. A plain kick (a short
          // press) never reaches the charge. The post-dash recovery isn't an injury: it resets as before.
          const hurt = currentInjury(pp);
          if (!hurt) {
            pp.activation = 0;
            return;
          }
          if (!pp.slideUsed && pp.activation > slideChargeThreshold) {
            pp.slideUsed = true; // one notice per hold (released → slideUsed false, below)
            const now = Date.now();
            if (now - pp.injuryNoticeAt >= injuryNoticeEveryMs) {
              pp.injuryNoticeAt = now;
              sendReminder(hurt, pp);
            }
          }
          return;
        }
        // Slide fires while X is still held, once the charge threshold is
        // reached (R19/note 2: slideChargeThreshold, ~0.5s longer than before).
        // slideUsed caps it at one slide per hold. R19/note 33: no longer gated on
        // game.inPlay, so a player can slide during a set-piece "ready" window
        // (ball placed, not yet live) to take it with a dash. slide() still guards
        // against the fly-out animation, cooldown and slowdown.
        // Skip entirely for a SLOWED (fouled) player: they can't slide anyway (slide()
        // early-returns on slowdown), and letting this fire would reset their activation at
        // slideChargeThreshold and interrupt the ~1s foul-claim hold.
        // Charged but standing (or nearly): the dash would launch nothing, so the hold just WAITS — still charged, nothing
        // spent — and fires on the first batch he's moving at slideMinSpeed, X still down. On cooldown it goes through to
        // slide() anyway, for the ⏳ reminder.
        const tooSlow =
          Math.hypot(props.xspeed, props.yspeed) < slideMinSpeed && pp.cooldownUntil <= new Date().getTime();
        if (!pp.slowdown && !pp.slideUsed && pp.activation > slideChargeThreshold && !tooSlow) {
          pp.slideUsed = true;
          pp.activation = 0;
          slide(game, pp);
        }
      } else {
        // When X is RELEASED
        pp.activation = 0;
        pp.slideUsed = false;
        pp.heldThroughRestart = false; // let go: his next press may take a restart (rejectHeldKick)
      }
    });
};

// Dash shot. On a real kick (called from onPlayerBallKick, AFTER applyRotation so the
// ball carries the kick impulse and game.ballRotation is fresh) while moving faster than
// a normal run — only possible mid-dash — the EXCESS velocity transfers to the ball like
// a real strike: its component along the shot line adds speed (aim preserved) — or, on a
// dash kick sent against the dash, takes it off (dashShotAgainstFactor) — its
// component across the shot line amplifies the curve applyRotation just computed (whose
// gravity already points opposite the player's motion, so a perpendicular swipe bends
// sideways). At/below dashShotBaseSpeed this is a no-op, so ordinary kicks are untouched.
// Detects the dash by pure speed (not p.sliding, which handleBallTouch clears on contact
// before the kick can fire — a dribble-into-dash would never register via the flag).
//
// `setPiece`: the first kick of a powered restart (corner, goal kick, free kick — the "quicker ball"). There a dash kick
// gains pace from the WHOLE excess, whatever the angle, not just its part along the shot: a pure tangent swipe still
// comes out faster (on top of the light set-piece ball), and keeps its spin. Past the tangent (kicked back against the
// dash) it blends into the usual take-off: perp + par runs from +excess at 90° to −excess at 180°, so no jump anywhere.
export const applyDashShot = (game: Game, p: PlayerAugmented, setPiece = false) => {
  if (!dashShotEnabled) return; // feature flag off → every kick behaves exactly as before
  const props = room.getPlayerDiscProperties(p.id);
  if (!props) return;
  const speed = Math.hypot(props.xspeed, props.yspeed);
  const excess = speed - dashShotBaseSpeed;
  if (excess <= 0) return; // at/below run speed → identical to a normal kick
  const ball = game.kickBallVelocity(); // after applyRekick's rewrite, which a plain read wouldn't see yet
  if (!ball) return;
  const ballSpeed = Math.hypot(ball.x, ball.y);
  if (ballSpeed < 0.1) return; // degenerate: no outgoing direction to work with
  const ux = ball.x / ballSpeed;
  const uy = ball.y / ballSpeed;
  const ex = props.xspeed * (excess / speed);
  const ey = props.yspeed * (excess / speed);
  const par = ex * ux + ey * uy; // excess aligned with the shot → power
  const perp = Math.abs(ex * uy - ey * ux); // excess across the shot → spin
  if (setPiece && inDash(p)) {
    const gain = par >= 0 ? excess : perp + par; // = excess at 90°, so both halves meet
    const faster = Math.max(0, ballSpeed + dashShotPowerFactor * gain); // floored at a standing ball, never turned around
    game.setKickBallVel({ x: ux * faster, y: uy * faster });
  } else if (par > 0) {
    game.setKickBallVel({
      x: ball.x + ux * dashShotPowerFactor * par,
      y: ball.y + uy * dashShotPowerFactor * par,
    });
  } else if (par < 0 && inDash(p)) {
    // Kicked against the dash (dashing away from where the ball goes): that excess comes OFF the shot. Only on a
    // real dash kick — the ones applyRekick already lifted to at least a normal kick — so a shoved player is never
    // docked. Floored at a standing ball, never turned around.
    const slower = Math.max(0, ballSpeed + dashShotAgainstFactor * par);
    game.setKickBallVel({ x: ux * slower, y: uy * slower });
  }
  if (perp > 0.01 && game.ballRotation.power > 0) {
    game.ballRotation.power += dashShotSpinFactor * perp;
    writeBallRotation(game); // re-stamp the amplified curve on the kick tick itself
  }
};

// Rekick (src/rekick.ts). Called from onPlayerBallKick for a dash kick or the first kick after a corner
// take, after applyPowershot (whose take-back of a stolen charge must already be in the ball's speed) and
// BEFORE applyDashShot (which then finds the ball on the kick line and adds its full excess). The kick line
// is the engine's own: kicker's centre → ball's centre, both still where the kick found them. The incoming
// velocity is ballPrev — captured at the end of the last tick, nothing touches the ball before this tick's
// kick — and what the kick added is the change along that line (powershot boost included). `corner`: the corner
// rebound's version (only on a ball faster than the kick, ramped in, scaled down); otherwise the dash one.
export const applyRekick = (game: Game, p: PlayerAugmented, corner: boolean) => {
  if (!rekickEnabled || !game.ballPrev) return;
  const props = room.getPlayerDiscProperties(p.id);
  const ball = room.getDiscProperties(0);
  const out = game.kickBallVelocity(); // a stolen powershot already taken back (applyPowershot) counts
  if (!props || !ball || !out) return;
  const dx = ball.x - props.x;
  const dy = ball.y - props.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return;
  const nx = dx / d;
  const ny = dy / d;
  const vIn = { x: game.ballPrev.vx, y: game.ballPrev.vy };
  const j = (out.x - vIn.x) * nx + (out.y - vIn.y) * ny;
  if (j <= 0) return;
  const kick = { x: nx * j, y: ny * j };
  const v = corner
    ? cornerRekickVelocity(vIn, kick, rekickOpposedTax, rekickCornerRamp, rekickCornerPower)
    : rekickVelocity(vIn, kick, rekickOpposedTax);
  if (v) game.setKickBallVel(v);
};

const slide = async (game: Game, p: PlayerAugmented) => {
  if (p.slowdown) {
    return;
  }
  if (game.animation) {
    room.setPlayerAvatar(p.id, null);
    return;
  }
  const props = room.getPlayerDiscProperties(p.id);
  if (p.cooldownUntil > new Date().getTime()) {
    sendReminder(
      `⏳ Recuperando el aire… ${Math.ceil((p.cooldownUntil - new Date().getTime()) / 1000)}s`,
      p,
    );
    p.activation = 0;
    return;
  }
  room.setPlayerDiscProperties(p.id, {
    xspeed: props.xspeed * slideSpeedMultiplier,
    yspeed: props.yspeed * slideSpeedMultiplier,
    xgravity: -props.xspeed * 0.026,
    ygravity: -props.yspeed * 0.026,
  });
  p.slidePlayedBall = false; // fresh slide — hasn't played the ball yet (see checkFoul / handleBallTouch)
  // Seed the pre-contact velocity with the dash LAUNCH velocity, so a collision on the very
  // first tick of the slide is still judged on the real (pre-impact) speed/direction.
  p.slidePrevVel = {
    x: props.xspeed * slideSpeedMultiplier,
    y: props.yspeed * slideSpeedMultiplier,
  };
  p.dashAvatarToken = ++p.avatarToken; // token the 👟 so its clear (here / onPlayerBallKick) can't wipe a later card/injury
  room.setPlayerAvatar(p.id, "👟");
  p.cooldownUntil = new Date().getTime() + 17000;
  if (process.env.DEBUG) {
    p.cooldownUntil = new Date().getTime() + 3000;
  }
  p.sliding = true;
  // The dash's start: every kick and touch inside it counts as a dash kick (index.ts inDash), however slow he is by then.
  p.dashStartedAt = Date.now();
  await sleep(slideDurationMs);
  p.sliding = false;
  const recoverUntil = new Date().getTime() + 2500; // post-dash slow recovery (also how long the 👟 shows)
  // An injury taken DURING the dash (fouled by another dasher) that outlasts the recovery stands: overwriting it used to
  // cut a 10–59 s injury down to 2.5 s (and clear its 🩹/🩼/🦽 with it). The recovery only replaces a shorter slowdown.
  if (!(p.slowdown && p.slowdownUntil > recoverUntil)) {
    p.slowdown = 0.13;
    p.slowdownUntil = recoverUntil;
  }
  // Show the 👟 through the slide AND the brief recovery, clearing it the moment the player
  // regains normal movement (the recovery slowdown ends) — NOT for the whole dash cooldown. A
  // per-tick sweep (clearExpiredDashIcons) reverts it, so a stranded icon can't survive.
  p.dashIconUntil = recoverUntil;
};

// Per-tick sweep: once a player regains normal movement after a slide (dashIconUntil = the
// recovery-slowdown end), revert the 👟 to their own avatar — but only if it's still the current
// avatar (a card/injury set meanwhile owns it and must not be wiped). One-shot per dash
// (dashIconUntil is zeroed), self-healing, and uses the live augmented player.
export const clearExpiredDashIcons = () => {
  const now = new Date().getTime();
  players.forEach((p) => {
    if (p.dashIconUntil && now >= p.dashIconUntil) {
      p.dashIconUntil = 0;
      // Revert the 👟 to the base (injury) avatar if still hurt, else blank — but only if the
      // 👟 is still current (a card/injury set meanwhile owns it and must not be wiped).
      if (p.avatarToken === p.dashAvatarToken) revertToBaseAvatar(p);
    }
  });
};

// Write the current ballRotation curve to the ball disc without decaying it. Called
// straight from the kick (applyRotation) so the curve is on the ball from the very first
// tick — the batched rotateBall used to be the only writer, leaving the shot flying with
// the STALE previous gravity for up to 6 ticks before visibly snapping onto the new curve.
export const writeBallRotation = (game: Game) => {
  if (game.ballRotation.power < 0.02) {
    room.setDiscProperties(0, {
      xgravity: 0,
      ygravity: 0,
    });
    return;
  }
  room.setDiscProperties(0, {
    xgravity: 0.01 * game.ballRotation.x * game.ballRotation.power,
    ygravity: 0.01 * game.ballRotation.y * game.ballRotation.power,
  });
};

export const rotateBall = (game: Game) => {
  writeBallRotation(game);
  if (game.ballRotation.power < 0.02) {
    game.ballRotation.power = 0;
    return;
  }
  //game.ballRotation.power *= 0.95;
  game.ballRotation.power *= 0.735;
};
