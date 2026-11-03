import { toAug, room, players, PlayerAugmented, Game, revertToBaseAvatar } from "../index";
import { sendMessage, sendReminder } from "./message";
import { freeKick, penalty } from "./out";
import { handleLastTouch } from "./offside";
import {
  defaults,
  slideChargeThreshold,
  slideSpeedMultiplier,
  dashShotEnabled,
  dashShotBaseSpeed,
  dashShotPowerFactor,
  dashShotSpinFactor,
  foulClaimActivation,
} from "./settings";
import { sleep } from "./utils";
import { isPenalty } from "./foul";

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
            penalty(game, pp.team, { ...pp.fouledAt });
            pp.activation = 0;
            pp.canCallFoulUntil = 0;
            return;
          }
          freeKick(game, pp.team, pp.fouledAt);
          pp.activation = 0;
          pp.canCallFoulUntil = 0;
          return;
        }
        if (pp.slowdown && new Date().getTime() > pp.canCallFoulUntil) {
          pp.activation = 0;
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
        if (!pp.slowdown && !pp.slideUsed && pp.activation > slideChargeThreshold) {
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
// a real strike: its component along the shot line adds speed (aim preserved), its
// component across the shot line amplifies the curve applyRotation just computed (whose
// gravity already points opposite the player's motion, so a perpendicular swipe bends
// sideways). At/below dashShotBaseSpeed this is a no-op, so ordinary kicks are untouched.
// Detects the dash by pure speed (not p.sliding, which handleBallTouch clears on contact
// before the kick can fire — a dribble-into-dash would never register via the flag).
export const applyDashShot = (game: Game, p: PlayerAugmented) => {
  if (!dashShotEnabled) return; // feature flag off → every kick behaves exactly as before
  const props = room.getPlayerDiscProperties(p.id);
  if (!props) return;
  const speed = Math.hypot(props.xspeed, props.yspeed);
  const excess = speed - dashShotBaseSpeed;
  if (excess <= 0) return; // at/below run speed → identical to a normal kick
  const ball = room.getDiscProperties(0);
  if (!ball) return;
  const ballSpeed = Math.hypot(ball.xspeed, ball.yspeed);
  if (ballSpeed < 0.1) return; // degenerate: no outgoing direction to work with
  const ux = ball.xspeed / ballSpeed;
  const uy = ball.yspeed / ballSpeed;
  const ex = props.xspeed * (excess / speed);
  const ey = props.yspeed * (excess / speed);
  const par = ex * ux + ey * uy; // excess aligned with the shot → power
  const perp = Math.abs(ex * uy - ey * ux); // excess across the shot → spin
  if (par > 0) {
    room.setDiscProperties(0, {
      xspeed: ball.xspeed + ux * dashShotPowerFactor * par,
      yspeed: ball.yspeed + uy * dashShotPowerFactor * par,
    });
  }
  if (perp > 0.01 && game.ballRotation.power > 0) {
    game.ballRotation.power += dashShotSpinFactor * perp;
    writeBallRotation(game); // re-stamp the amplified curve on the kick tick itself
  }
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
  await sleep(900);
  p.sliding = false;
  p.slowdown = 0.13;
  p.slowdownUntil = new Date().getTime() + 2500; // post-dash slow recovery (also how long the 👟 shows)
  // Show the 👟 through the slide AND the brief recovery, clearing it the moment the player
  // regains normal movement (the recovery slowdown ends) — NOT for the whole dash cooldown. A
  // per-tick sweep (clearExpiredDashIcons) reverts it, so a stranded icon can't survive.
  p.dashIconUntil = p.slowdownUntil;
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
