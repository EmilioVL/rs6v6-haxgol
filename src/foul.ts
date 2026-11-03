import { Game, room, PlayerAugmented, toAug, players, game, setTimedAvatar } from "../index";
import {
  defaults,
  box,
  mapBounds,
  cardAvatarMs,
  slideFoulMinSpeed,
  maxSlideSpeed,
  flagrantFoulDist,
  distMultMax,
  yellowThreshold,
  redThreshold,
  foulPowerMin,
  foulPowerMax,
  accumJitterDown,
  accumJitterUp,
  foulAccumDecayPerSec,
  mildInjurySec,
  severeInjurySec,
  foulClaimStartWindowMs,
  foulClaimHoldMs,
  slideContactMargin,
  hardFoulSpeed,
  hardFoulRampStart,
  hardFoulAlignment,
  sweptTouchMargin,
  lastManMaxMult,
  lastManMaxDist,
  freeKickBlockRadius,
  hardFoulRedDist,
  foulBehindMaxMult,
  foulBehindSatDiameters,
  foulBallTouchMargin,
  foulBallStrikeDelta,
} from "./settings";
import { ballStruck, judgeDash, dashHardness, mutualCharge } from "./foulGeometry";
import { sendMessage } from "./message";
import { endMatch, teamName } from "./matchClock";

export const isPenalty = (victim: PlayerAugmented) => {
  const positiveX = Math.abs(victim.fouledAt.x);
  const isYInRange = Math.abs(victim.fouledAt.y) <= box.y;
  const boxSide = victim.team == 1 ? 1 : -1;
  const isInBox =
    positiveX >= box.x &&
    positiveX <= mapBounds.x &&
    Math.sign(victim.fouledAt.x) === boxSide;
  const result = isYInRange && isInBox;
  return result;
};

// Runs each tick BEFORE handleBallTouch (see onGameTick), so a slider that hasn't yet played the
// ball is still `sliding` when we evaluate a collision. This is the room I/O — sampling the ball,
// finding the nearest opponent in the collision zone, rolling the pre-contact velocity sample — and
// judgeDash (src/foulGeometry.ts) is the decision, where the ordering of the rules is spelled out.
// The one worth knowing here: PLAYING THE BALL FIRST EXEMPTS THE WHOLE DASH, hard direct hits
// included, but only on real evidence of a touch — being merely nearer the ball than the man is not
// evidence and does not excuse a full-force charge.
// Players already carrying slidePlayedBall are filtered out: that latch is set here, by
// handleBallTouch, and by onPlayerBallKick, and cleared at each dash start (superpower.ts slide()).
// The directional gate inside handleSlide (only foul when closing on the victim) still applies.
export const checkFoul = async () => {
  const ball = room.getDiscProperties(0);
  if (!ball) {
    return;
  }
  const ballPos = { x: ball.x, y: ball.y };
  // Was the ball struck by SOMEBODY this tick, and if so where was it when that happened? Momentum
  // is the one witness that survives the tick granularity: the engine resolves the collision and
  // separates the discs inside a single physics step, so a fast dash's touch is invisible to any
  // position test by the time we sample — but the velocity it transferred is still there.
  // `game.ballPrev` is last tick's ball state (captureBallState runs at the END of onGameTick), and
  // damping comes off the disc so a struck powershot's heavier drag doesn't read as a strike.
  // Attribution to a particular dasher is the swept-path test inside dashPlayedBallFirst.
  const prev = game?.ballPrev ?? null;
  const struckAt =
    prev &&
    ballStruck(
      { x: prev.vx, y: prev.vy },
      { x: ball.xspeed, y: ball.yspeed },
      { x: ball.xgravity, y: ball.ygravity },
      ball.damping,
      foulBallStrikeDelta,
    )
      ? { x: prev.x, y: prev.y }
      : null;
  // Every player currently mid-dash, and their PRE-contact velocity sampled before any of them is
  // rolled forward below. The mutual-charge test reads another player's sample, so taking it inside
  // the loop would make the verdict depend on where each player happened to sit in the player list.
  // Dashers who already played the ball stay in this map (they can still be the other half of a
  // 50/50) but are not themselves judged.
  const dashers = room.getPlayerList().filter((p) => p.team != 0 && toAug(p).sliding);
  const preVel = new Map<number, { x: number; y: number }>();
  for (const d of dashers) {
    const dp = room.getPlayerDiscProperties(d.id);
    if (dp) preVel.set(d.id, toAug(d).slidePrevVel ?? { x: dp.xspeed, y: dp.yspeed });
  }
  dashers
    .filter((p) => !toAug(p).slidePlayedBall)
    .forEach((p) => {
      const aug = toAug(p);
      const props = room.getPlayerDiscProperties(p.id);
      if (!props) {
        return;
      }
      // Judge on the PRE-contact velocity (previous tick / dash launch). Haxball resolves the
      // collision during the physics step that precedes onGameTick, so `props` here is already
      // POST-impact: a head-on full-force hit is heavily slowed and often bounced backwards,
      // which used to fail the speed floor and the directional gate — the harder the foul, the
      // more likely it went unpunished. Roll the sample forward for the next tick immediately.
      const vel = preVel.get(p.id) ?? { x: props.xspeed, y: props.yspeed };
      aug.slidePrevVel = { x: props.xspeed, y: props.yspeed };
      const distToBall = Math.sqrt(
        (p.position.x - ballPos.x) ** 2 + (p.position.y - ballPos.y) ** 2,
      );
      const enemyTeam = p.team == 1 ? 2 : 1;
      let nearest: PlayerObject | null = null;
      let nearestDist = Infinity;
      for (const enemy of room
        .getPlayerList()
        .filter((pp) => pp.team == enemyTeam)) {
        const dist = Math.sqrt(
          (p.position.x - enemy.position.x) ** 2 +
            (p.position.y - enemy.position.y) ** 2,
        );
        if (
          dist < defaults.playerRadius * 2 + slideContactMargin &&
          dist < nearestDist
        ) {
          nearest = enemy;
          nearestDist = dist;
        }
      }
      // The whole decision, ordering included, lives in judgeDash (src/foulGeometry.ts). Note in
      // particular that ball-first is settled BEFORE "is there a victim": the tick that plays the
      // ball and the tick that reaches the opponent are usually DIFFERENT ticks, and by the later
      // one every trace of the touch is gone. That test used to sit behind an early return on "no
      // victim", so a dash that struck the ball with nobody alongside recorded nothing — and then
      // fouled on contact two ticks later.
      const verdict = judgeDash({
        vel,
        player: p.position,
        contact: props.radius + ball.radius,
        ballNow: ballPos,
        ballWhenStruck: struckAt,
        victim: nearest ? nearest.position : null,
        touchMargin: foulBallTouchMargin,
        sweptMargin: sweptTouchMargin,
        distToBall,
        distToMan: nearestDist,
        hardSpeed: hardFoulSpeed,
        hardAlignment: hardFoulAlignment,
        // A 50/50: the victim is mid-dash too and charging back just as hard. Both walk away.
        mutual:
          !!nearest &&
          toAug(nearest).sliding &&
          mutualCharge(
            vel,
            p.position,
            preVel.get(nearest.id) ?? { x: 0, y: 0 },
            nearest.position,
            slideFoulMinSpeed,
          ),
      });
      if (verdict === "playedBall") {
        aug.slidePlayedBall = true; // played the ball — the rest of this dash is clean
        return;
      }
      if (verdict === "foul" && nearest) {
        handleSlide(aug, toAug(nearest), vel);
      }
    });
};

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const randRange = (min: number, max: number) => min + Math.random() * (max - min);

// Last-man foul floor: if the slider is the last defender (no team-mate closer to their OWN
// goal — team 1 defends -x, team 2 +x), fouling always contributes at least a yellow, scaling
// toward lastManMaxMult the more isolated they are (distance to the second-to-last team-mate,
// saturating at lastManMaxDist) — the lone-sentinel case. Returns null when NOT the last man, else the contribution.
const lastManFloor = (slider: PlayerAugmented): number | null => {
  const gx = slider.team === 1 ? -mapBounds.x : mapBounds.x;
  const distToGoal = (pos: { x: number; y: number }) => Math.hypot(pos.x - gx, pos.y);
  const mates = room.getPlayerList().filter((p) => p.team === slider.team);
  const self = mates.find((p) => p.id === slider.id);
  if (!self) return null;
  const selfD = distToGoal(self.position);
  const others = mates.filter((p) => p.id !== slider.id);
  if (others.some((p) => distToGoal(p.position) < selfD)) return null; // not the last man
  if (others.length === 0) return yellowThreshold; // alone — minimum guaranteed yellow
  const secondLast = others.reduce((a, b) =>
    distToGoal(a.position) < distToGoal(b.position) ? a : b,
  );
  const dist = Math.hypot(
    self.position.x - secondLast.position.x,
    self.position.y - secondLast.position.y,
  );
  return lerp(yellowThreshold, lastManMaxMult, clamp01(dist / lastManMaxDist));
};

// Apply an injury to the victim: a token-guarded injury avatar (so a card set afterwards
// isn't wiped when this injury later expires — see slowdown.ts), a slowdown of the given
// strength, and a fixed (deterministic) duration.
const setInjury = (
  victim: PlayerAugmented,
  emoji: string,
  durMs: number,
  strength: number,
) => {
  victim.injuryAvatarToken = ++victim.avatarToken;
  victim.injuryAvatar = emoji; // base avatar: transients revert to this while still injured
  room.setPlayerAvatar(victim.id, emoji);
  victim.slowdown = strength;
  victim.slowdownUntil = new Date().getTime() + durMs;
};

// Slide-tackle resolution (2026-07-17 overhaul). Injuries and cards are DECOUPLED:
//   • No-foul floor — a slide coasting at/below normal running speed (the slow tail of a
//     dash) is NOT a foul at all.
//   • Injury (deterministic, speed-only) is applied to the victim on EVERY foul: mild 🩹
//     10–22s scaling with contact speed; severe ❌ 33–59s only on a straight red.
//   • Booking is driven by a persistent, decaying accumulation meter (`foulAccum`, 0→2Y). A
//     foul adds a speed base × a distance-to-ball multiplier. Far + fast ⇒ base ≥ redThreshold
//     ⇒ straight red (+ severe injury). Otherwise the (jittered) increment climbs the meter:
//     crossing yellowThreshold books a yellow, redThreshold a red (2nd yellow). The meter is
//     never reset by a yellow — it only decays with time (decayFoulAccum). The pending card
//     (`foulsMeter`) is a monotonic ratchet, shown at the next stoppage by announceCards.
// Re-fouling an already-hurt player is fine: it plays out as a fresh foul and OVERWRITES the
// injury (bounded naturally by the 17s slide cooldown per player).
const handleSlide = (
  slider: PlayerAugmented,
  victim: PlayerAugmented,
  vel: { x: number; y: number },
) => {
  slider.sliding = false;
  const sliderProps = room.getPlayerDiscProperties(slider.id);
  // `vel` is the PRE-contact velocity (see checkFoul) — the post-impact one would under-read a
  // hard hit and wrongly clear it.
  const speed = Math.sqrt(vel.x ** 2 + vel.y ** 2);
  if (speed <= slideFoulMinSpeed) {
    return; // no-foul floor: coasting slide, not a tackle
  }
  const victimProps = room.getPlayerDiscProperties(victim.id);
  // Directional gate: only a slide that is CLOSING on the victim is a foul. A dash boosts
  // velocity instantly, so "at the start of a dash" the actual speed is already high — but if
  // you're moving AWAY from (or past) the opponent, e.g. dashing off toward the ball, that's
  // not a foul even though a touching opponent is briefly in range.
  const closing =
    vel.x * (victimProps.x - sliderProps.x) +
    vel.y * (victimProps.y - sliderProps.y);
  if (closing <= 0) {
    return;
  }
  const ballPos = room.getBallPosition();
  const ballDist = Math.sqrt(
    (sliderProps.x - ballPos.x) ** 2 + (sliderProps.y - ballPos.y) ** 2,
  );
  const speedT = clamp01(
    (speed - slideFoulMinSpeed) / (maxSlideSpeed - slideFoulMinSpeed),
  );
  const distMult = 1 + (distMultMax - 1) * clamp01(ballDist / flagrantFoulDist);
  const foulPowerBase = lerp(foulPowerMin, foulPowerMax, speedT) * distMult;
  const severe = foulPowerBase >= redThreshold; // far + fast = straight-red-worthy

  victim.fouledAt = { x: victimProps.x, y: victimProps.y };
  victim.fouledBy = slider.name; // named when he claims it (superpower.ts)
  // Window to claim: must START holding within foulClaimStartWindowMs, and the ~1s hold
  // (foulClaimActivation) must complete before this deadline — i.e. finish by start+hold.
  victim.canCallFoulUntil =
    new Date().getTime() + foulClaimStartWindowMs + foulClaimHoldMs;
  sendMessage(
    "Te hicieron falta. Podés reclamarla manteniendo x durante los próximos segundos.",
    victim,
  );
  const power = Math.max(speed * 0.6, 0.7); // slowdown-strength scale only

  if (severe) {
    const durMs = lerp(severeInjurySec.min, severeInjurySec.max, speedT) * 1000;
    setInjury(victim, "❌", durMs, 0.045 * power);
    slider.foulAccum = Math.max(slider.foulAccum, redThreshold);
    slider.foulsMeter = Math.max(slider.foulsMeter, 2); // pending RED
  } else {
    const durMs = lerp(mildInjurySec.min, mildInjurySec.max, speedT) * 1000;
    setInjury(victim, "🩹", durMs, 0.032 * power);
    let increment =
      foulPowerBase * (1 + randRange(-accumJitterDown, accumJitterUp));
    let floored = false;
    // Every floor below is a MINIMUM contribution for a particular kind of foul, combined via max().
    // `floored` — which turns an existing booking into a second yellow — is only set when a floor
    // actually GUARANTEES a yellow. The scaled floors can land under that, and a partial floor must
    // never promote an already-booked player straight to red.
    const applyFloor = (v: number) => {
      increment = Math.max(increment, v);
      if (v >= yellowThreshold) floored = true;
    };
    // How committed the dash was, 0→1 over [hardFoulSpeed, maxSlideSpeed] once aimed at the man.
    // Replaces a boolean that flipped at exactly 6.0 — the middle of the speed range real contacts
    // land in, so a hair either side meant a guaranteed yellow or nothing at all.
    const hardness = dashHardness(
      vel,
      sliderProps,
      victimProps,
      hardFoulRampStart,
      maxSlideSpeed,
      hardFoulAlignment,
    );
    // FAR HARD-DASH floor: a committed dash from beyond the free-kick circle, ramping to a straight
    // red by hardFoulRedDist (half the back line) from the ball.
    if (hardness > 0 && ballDist > freeKickBlockRadius) {
      const t = clamp01(
        (ballDist - freeKickBlockRadius) / (hardFoulRedDist - freeKickBlockRadius),
      );
      applyFloor(hardness * lerp(yellowThreshold, redThreshold, t));
    }
    // LAST-MAN floor: fouling as the last defender always contributes ≥ a yellow, scaling with
    // how isolated the last man is. Deliberately NOT speed-scaled — this one is about the position,
    // not the force, and it is the floor we want to keep biting.
    const lastMan = lastManFloor(slider);
    if (lastMan != null) applyFloor(lastMan);
    // FROM-BEHIND floor: project the ball onto the victim→fouler axis. If it's BEHIND the victim
    // (away from the fouler — the fouler wasn't going for the ball), always ≥ a yellow, ramping to
    // foulBehindMaxMult by foulBehindSatDiameters player-diameters behind.
    const dx = sliderProps.x - victimProps.x;
    const dy = sliderProps.y - victimProps.y;
    const axisLen = Math.hypot(dx, dy);
    if (axisLen > 0) {
      const s =
        ((ballPos.x - victimProps.x) * dx + (ballPos.y - victimProps.y) * dy) /
        axisLen; // signed projection of (ball − victim) onto victim→fouler
      if (s < 0) {
        const diameter = 2 * defaults.playerRadius;
        const t = clamp01(-s / (foulBehindSatDiameters * diameter));
        // Scaled by CONTACT SPEED. This floor used to guarantee a full yellow for any from-behind
        // contact at any speed above the no-foul floor, which made it the biggest single source of
        // bookings; now a gentle nudge adds a fraction and only a hard one books on its own.
        applyFloor(speedT * lerp(yellowThreshold, foulBehindMaxMult, t));
      }
    }
    slider.foulAccum += increment;
    // A guaranteed-yellow (floored) foul while ALREADY booked = second yellow = red, even if the
    // decaying meter had dropped back under the red threshold.
    if (floored && slider.foulsMeter >= 1.5) {
      slider.foulsMeter = 2;
    }
    if (slider.foulAccum >= redThreshold) {
      slider.foulsMeter = Math.max(slider.foulsMeter, 2); // 2nd yellow → red
    } else if (slider.foulAccum >= yellowThreshold) {
      slider.foulsMeter = Math.max(slider.foulsMeter, 1.5); // yellow
    }
    // A DIRECT red — this foul pushed the fouler to a red with NO yellow shown yet (agresión sin
    // pelota, announced as a straight 🟥, not a 🟨🟨) — ALWAYS leaves the victim in the HEAVY injury
    // state (❌), like the severe branch. So upgrade the mild 🩹 set above. `cardsAnnounced < 1.5`
    // mirrors announceCards' `secondYellow` test, so the injury and the red-card call always agree.
    if (slider.foulsMeter >= 2 && slider.cardsAnnounced < 1.5) {
      const sevMs = lerp(severeInjurySec.min, severeInjurySec.max, speedT) * 1000;
      setInjury(victim, "❌", sevMs, 0.045 * power);
    }
  }
};

// Bleed the booking accumulation down over time: a player sitting just under a yellow drains
// to 0 over a full match (regularTimeSec) of clean play. Only the accumulation decays — a
// shown/pending card (foulsMeter/cardsAnnounced) stands. Called once per tick-batch.
let lastAccumDecay = Date.now();
export const decayFoulAccum = () => {
  const now = Date.now();
  const dt = (now - lastAccumDecay) / 1000;
  lastAccumDecay = now;
  if (dt <= 0) return;
  const dec = foulAccumDecayPerSec * dt;
  players.forEach((p) => {
    if (p.foulAccum > 0) p.foulAccum = Math.max(0, p.foulAccum - dec);
  });
};

// Show ONE player's pending card, if he has one. Returns true when it sent him off.
//   departed — he has already left the room: the card is still recorded (the reconnect lock), but
//              there's no avatar or team left to change.
const showCards = (
  game: Game,
  p: (typeof players)[number],
  opts: { departed?: boolean; whistle?: boolean } = {},
): boolean => {
  const departed = !!opts.departed;
  if (p.foulsMeter <= p.cardsAnnounced) return false;
  let red = false;
  if (p.foulsMeter > 1 && p.foulsMeter < 2) {
    if (!departed) setTimedAvatar(p, "🟨", cardAvatarMs); // shows briefly, then reverts (not forever)
    sendMessage(`🟨 Tarjeta⁠​⁠ amarilla para ${p.name}.`);
  } else if (p.foulsMeter >= 2) {
    p.avatarToken++; // invalidate any pending yellow-avatar revert timer so 🟥 sticks
    if (!departed) room.setPlayerAvatar(p.id, "🟥");
    if (!departed) room.setPlayerTeam(p.id, 0);
    p.team = 0; // optimistic — getPlayerList() won't reflect the move until the next tick
    // A red that FOLLOWS a shown yellow is a second-yellow (🟨🟨🟥); a straight red is 🟥.
    const secondYellow = p.cardsAnnounced >= 1.5;
    sendMessage(
      secondYellow
        ? `🟨🟨🟥 Segunda amarilla: ${p.name} se va expulsado.`
        : `🟥 Roja directa para ${p.name}.`,
    );
    red = true;
  }
  p.cardsAnnounced = p.foulsMeter;
  return red;
};

export const announceCards = (game: Game) => {
  let redIssued = false;
  players
    .filter((p) => p.team != 0)
    .forEach((p) => {
      if (showCards(game, p)) redIssued = true;
    });
  if (redIssued && game) endIfRedCardedOut(game);
};

/* A player LEAVING THE PITCH — leaving the room (a kick included) — with a card still to be shown.
 * Cards wait for the next stoppage, but a player already off the pitch is never shown one, so quitting
 * before it would WIPE a red and allow a clean return on reconnecting. So his card is shown the moment
 * he leaves. Returns true when it sent him off.
 */
export const showCardsOnExit = (
  game: Game | null,
  p: (typeof players)[number],
  departed = false,
): boolean => {
  if (!game || (p.team !== 1 && p.team !== 2)) return false;
  const red = showCards(game, p, { departed });
  if (red) endIfRedCardedOut(game);
  return red;
};

/* THE FINAL WHISTLE. A match can end without a restart that shows cards — the ball crossing the halfway
 * line after time is up — and a card still waiting was then never shown. It's shown here instead. If
 * that red leaves a side with nobody and the match isn't concluding yet, it's decided as a forfeit,
 * exactly as a second earlier.
 */
export const showCardsAtWhistle = (game: Game) => {
  let redIssued = false;
  players
    .filter((p) => p.team != 0)
    .forEach((p) => {
      if (showCards(game, p, { whistle: true })) redIssued = true;
    });
  if (redIssued) endIfRedCardedOut(game);
};

// If a red card just left one team with NOBODY able to play, the other team wins by forfeit — end the
// match now. Only called when a red was actually issued (a team merely emptied by leavers never
// triggers this).
const endIfRedCardedOut = (game: Game) => {
  if (!game.concluding) {
    // "alive" = on-team players NOT sent off this match. A just-sent-off player has
    // cardsAnnounced ≥ 2 (set above), so they're excluded even before their setPlayerTeam(0)
    // reflects in the team field.
    const alive = (t: 1 | 2) =>
      players.filter(
        (pp) => pp.team === t && pp.cardsAnnounced < 2 && pp.foulsMeter < 2,
      ).length;
    const winner: 1 | 2 | null =
      alive(1) === 0 && alive(2) > 0 ? 2 : alive(2) === 0 && alive(1) > 0 ? 1 : null;
    const sc = room.getScores();
    if (winner && sc) {
      game.concluding = true;
      const winnerName = teamName(winner === 1 ? 1 : 2);
      const loserName = teamName(winner === 1 ? 2 : 1);
      sendMessage(
        `🟥 ${loserName} se quedó sin jugadores por expulsiones. ¡Gana ${winnerName} por abandono!`,
      );
      endMatch(sc, winner);
    }
  }
};
