import { room, Game, toAug, players } from "../index";
import {
  mapBounds,
  goals,
  defaults,
  colors,
  secondBallId,
  setPieceFieldMargin,
  pitchCorner,
} from "./settings";
import { outLine } from "./outLine";
import { sleep } from "./utils";
import { pausePulse } from "./pause";
import { sendReminder, sendMessage } from "./message";
import { placeFreeKickDefenders } from "./freeKickPlacement";
import { announceCards } from "./foul";
import {
  penaltyPoint,
  penaltyArmMs,
  penaltyBallInvMass,
  penaltyKickSpeed,
  freeKickArmMs,
  freeKickBlockRadius,
} from "./settings";

// Set-piece countdown: the ball waits at rest, then flickers as a warning, and
// finally times out (caller changes side / awards a corner). Grace then flicker.
const BLINK_STEP_MS = 100;
const BLINK_GRACE_STEPS = 60; // 6s before the ball starts flickering
const BLINK_TOTAL_STEPS = 90; // +3s of flicker, then timeout

// Where each restart keeps players out — the OTHER side for a throw-in / goal kick / corner / free
// kick, everyone but the taker and the keeper for a penalty. The restart functions below apply these
// to the players already on the pitch; legalSubEntry applies the very same ones to a substitute who
// arrives while the restart is pending, so the two can never disagree.
const THROW_IN_LIMIT_Y = 450; // an opponent past this |y| on the throw's side...
const THROW_IN_KEEP_Y = 440; // ...is moved back to this |y|
const BOX_LIMIT_X = 830; // goal kick / penalty box: past this |x| on that goal's side...
const BOX_HALF_Y = 330; // ...and within this |y|...
const BOX_KEEP_X = 825; // ...is moved back to this |x|
const CORNER_BLOCK_OFFSET = 60; // the corner's blocker disc sits this far beyond the corner...
const CORNER_BLOCK_RADIUS = 420; // ...with this radius

// `flicker` (R20): whether the ball flashes as a "time running out" warning.
// Only for restarts where the timer expiring loses possession (outballs, goal
// kicks); off for free kicks and corners (there, expiry only drops the force
// field). The ball is always left white — the flicker is a transient effect, not
// a persistent colour (note 1 removed the persistent tint).
const blink = async (
  game: Game,
  savedEventCounter: number,
  forTeam: TeamID,
  flicker: boolean,
) => {
  for (let i = 0; i < BLINK_TOTAL_STEPS; i++) {
    if (!room.getScores()) {
      return;
    }
    // Cancel blink if the game stopped, the ball is back in play, or another out started
    if (game.stopped || game.inPlay || savedEventCounter != game.eventCounter) {
      if (flicker) room.setDiscProperties(0, { color: colors.white });
      return true;
    }
    if (flicker && i >= BLINK_GRACE_STEPS) {
      const blinkColor = forTeam == 1 ? colors.red : colors.blue;
      if (Math.floor(i / 2) % 2 == 0) {
        room.setDiscProperties(0, { color: blinkColor });
      } else {
        room.setDiscProperties(0, { color: colors.white });
      }
    }
    await sleep(BLINK_STEP_MS);
  }
  if (flicker) room.setDiscProperties(0, { color: colors.white });
};

export const handleBallOutOfBounds = (game: Game) => {
  if (!game.inPlay || game.animation) {
    return;
  }
  const ball = room.getDiscProperties(0);
  const lastTouchTeamId = game.lastTouch?.byPlayer.team;
  // Which line it went out over, if any (src/outLine.ts): end line = the WHOLE ball past it and not in the
  // goal; sideline = past mapBounds.y; near a corner, the 135° line through the pitch's corner decides.
  const line = outLine(ball.x, ball.y, { bounds: mapBounds, corner: pitchCorner, goalY: goals.y, radius: defaults.ballRadius });
  // LEFT and RIGHT BORDER, but not in GOAL.
  if (line === "end") {
    throwFakeBall(ball);
    if (ball.x < 0) {
      // LEFT BORDER
      if (lastTouchTeamId == 1) {
        cornerKick(game, 2, ball);
      } else if (lastTouchTeamId == 2) {
        goalKick(game, 1, ball);
      }
    } else {
      // RIGHT BORDER
      if (lastTouchTeamId == 1) {
        goalKick(game, 2, ball);
      } else if (lastTouchTeamId == 2) {
        cornerKick(game, 1, ball);
      }
    }
  }
  // UPPER and LOWER BORDER
  //if (Math.abs(ball.x) > mapBounds.x && Math.abs(ball.y) > goals.y) {
  else if (line === "side") {
    throwFakeBall(ball);
    throwIn(game, lastTouchTeamId == 1 ? 2 : 1, ball);
  }
};

const cornerKick = async (
  game: Game,
  forTeam: TeamID,
  pos: { x: number; y: number },
) => {
  announceCards(game);
  game.eventCounter += 1;
  if (forTeam === 1 || forTeam === 2)
    game.lastSetPiece = { type: "corner", team: forTeam, takerId: null };
  game.awaitingKickTeam = forTeam === 1 || forTeam === 2 ? forTeam : null; // last-play rule
  game.outSetPiece = "corner"; // a correctly-claimed foul may cancel this
  game.skipOffsideCheck = true; // R17: no offside directly from a corner
  game.rotateNextKick = true; // R20: quicker ball; set before throwRealBall (now synchronous)
  const savedEventCounter = game.eventCounter;
  const spot = {
    x: Math.sign(pos.x) * (mapBounds.x - 10),
    y: (mapBounds.y - 20) * Math.sign(pos.y),
  };
  // Only `forTeam` may kick it — see rejectSetPieceKick.
  if (forTeam === 1 || forTeam === 2)
    game.setPieceFor = { team: forTeam, ...spot };
  throwRealBall(game, forTeam, spot, savedEventCounter);
  const blockerId = forTeam == 1 ? 2 : 1;
  const notBlockerId = forTeam == 1 ? 1 : 2;
  room.setDiscProperties(blockerId, {
    x: (mapBounds.x + CORNER_BLOCK_OFFSET) * Math.sign(pos.x),
    y: (mapBounds.y + CORNER_BLOCK_OFFSET) * Math.sign(pos.y),
    radius: CORNER_BLOCK_RADIUS,
  });
  room.setDiscProperties(notBlockerId, { x: 500, y: 1200 });
  room
    .getPlayerList()
    .filter((p) => p.team != 0)
    .forEach((p) => {
      room.setPlayerDiscProperties(p.id, { invMass: 1000000 });
    });

  const r = await blink(game, savedEventCounter, forTeam, false); // corner: no flicker
  if (r) {
    return;
  }

  clearCornerBlocks();
  // The countdown expired: a corner's timeout only drops the force field, so the restart is no
  // longer protected and play resumes normally — release the kick entitlement too, or the ball
  // would stay un-kickable by the defending side forever if the corner was never taken.
  if (game.eventCounter === savedEventCounter) game.setPieceFor = null;
};

const goalKick = async (
  game: Game,
  forTeam: TeamID,
  pos: { x: number; y: number },
) => {
  announceCards(game);
  game.eventCounter += 1;
  game.lastSetPiece = null; // goal kick breaks any corner/free-kick goal chain
  game.awaitingKickTeam = null; // a goal kick is NOT one of the granted last-play set pieces
  game.outSetPiece = "goalKick"; // a correctly-claimed foul may cancel this
  game.rotateNextKick = true; // R20: quicker ball; set before throwRealBall (now synchronous)
  const savedEventCounter = game.eventCounter;
  const spot = { x: Math.sign(pos.x) * (mapBounds.x - 80), y: 0 };
  // Only the defending team may take their own goal kick (rejectSetPieceKick). Note this is
  // tracked SEPARATELY from awaitingKickTeam, which stays null above because a goal kick is not
  // one of the last-play set pieces.
  if (forTeam === 1 || forTeam === 2)
    game.setPieceFor = { team: forTeam, ...spot };
  throwRealBall(game, forTeam, spot, savedEventCounter);
  room
    .getPlayerList()
    .filter((p) => p.team != 0)
    .forEach((p) => {
      room.setPlayerDiscProperties(p.id, { invMass: 1000000 });
      if (p.team != forTeam) {
        // Collide with Box' joints
        room.setPlayerDiscProperties(p.id, {
          cGroup:
            room.CollisionFlags.red |
            room.CollisionFlags.blue |
            room.CollisionFlags.c0,
        });
        // Move back from the line
        if (
          Math.sign(pos.x) * p.position.x > BOX_LIMIT_X &&
          p.position.y > -BOX_HALF_Y &&
          p.position.y < BOX_HALF_Y
        ) {
          room.setPlayerDiscProperties(p.id, { x: Math.sign(pos.x) * BOX_KEEP_X });
        }
      }
    });

  const r = await blink(game, savedEventCounter, forTeam, true); // goal kick: flicker (timeout loses possession → corner)
  if (r) {
    return;
  }
  // Goal kick not taken in time → corner for the opposing team.
  if (!room.getScores() || game.eventCounter != savedEventCounter) {
    return;
  }
  clearGoalKickBlocks();
  const oppTeam = forTeam == 1 ? 2 : 1;
  game.animation = true; // moving the ball can re-trigger detection; suppress until corner sets up
  // Corner goes to the same side the ball originally left (pos.y), not a random
  // one (cornerKick takes the sign of y for the corner side).
  cornerKick(game, oppTeam, { x: pos.x, y: pos.y });
};

const throwIn = async (
  game: Game,
  forTeam: TeamID,
  pos: { x: number; y: number },
) => {
  announceCards(game);
  const currentGameId = game.id;
  game.eventCounter += 1;
  game.lastSetPiece = null; // throw-in breaks any corner/free-kick goal chain
  game.awaitingKickTeam = forTeam === 1 || forTeam === 2 ? forTeam : null; // last-play rule
  game.outSetPiece = "throwIn"; // a correctly-claimed foul may cancel this
  game.skipOffsideCheck = true;
  game.rotateNextKick = false; // R20: outballs use a normal (not "quicker") ball; set before throwRealBall (now synchronous)
  const savedEventCounter = game.eventCounter;
  // Inside the pitch: near a corner a throw-in can now be given with the ball's centre past the end line
  // (src/outLine.ts), and it's taken from the sideline, a corner's distance in — like a corner's spot.
  const spot = { x: Math.max(-(mapBounds.x - 10), Math.min(mapBounds.x - 10, pos.x)), y: Math.sign(pos.y) * mapBounds.y };
  // THE case that prompted this: the ball is placed exactly where it crossed the line, so the
  // player who put it out is standing right there — only `forTeam` may kick it now.
  if (forTeam === 1 || forTeam === 2)
    game.setPieceFor = { team: forTeam, ...spot };
  throwRealBall(game, forTeam, spot, savedEventCounter);
  if (forTeam == 1) {
    if (pos.y < 0) {
      // show top red line
      room.setDiscProperties(17, { x: 1149 });
      // hide top blue line
      room.setDiscProperties(19, { x: -1149 });
    } else {
      // show bottom red line
      room.setDiscProperties(21, { x: 1149 });
      // hide bottom blue line
      room.setDiscProperties(23, { x: -1149 });
    }
  } else {
    if (pos.y < 0) {
      // show top blue line
      room.setDiscProperties(19, { x: 1149 });
      // hide top red line
      room.setDiscProperties(17, { x: -1149 });
    } else {
      // show bottom blue line
      room.setDiscProperties(23, { x: 1149 });
      // hide bottom red line
      room.setDiscProperties(21, { x: -1149 });
    }
  }

  // Only the throw's-edge distance barrier is enabled: the top line (y=-460) is collision group
  // c1, the bottom line (y=+460) is c3 (split in rs5.hbs). Giving defenders BOTH used to trap a
  // player in the far strip behind the opposite barrier during a throw at the near edge.
  const barrier =
    pos.y < 0 ? room.CollisionFlags.c1 : room.CollisionFlags.c3;
  room
    .getPlayerList()
    .filter((p) => p.team != 0)
    .forEach((p) => {
      if (!room.getScores()) {
        return;
      }
      room.setPlayerDiscProperties(p.id, { invMass: 1000000 });
      const defCf =
        p.team == 1 ? room.CollisionFlags.red : room.CollisionFlags.blue;
      if (p.team == forTeam) {
        room.setPlayerDiscProperties(p.id, { cGroup: defCf });
      } else {
        // Collide with the throw's-edge distance line only.
        room.setPlayerDiscProperties(p.id, {
          cGroup: room.CollisionFlags.red | room.CollisionFlags.blue | barrier,
        });
        // Move back from the line
        if (p.position.y < -THROW_IN_LIMIT_Y && pos.y < 0) {
          room.setPlayerDiscProperties(p.id, { y: -THROW_IN_KEEP_Y });
        } else if (p.position.y > THROW_IN_LIMIT_Y && pos.y > 0) {
          room.setPlayerDiscProperties(p.id, { y: THROW_IN_KEEP_Y });
        }
      }
    });

  const r = await blink(game, savedEventCounter, forTeam, true); // outball: flicker (timeout hands the throw to the other team)
  if (r) {
    return;
  }
  if (!room.getScores()) {
    return;
  } // if no game or next game started
  if (
    game &&
    (game.id != currentGameId || game.eventCounter != savedEventCounter)
  ) {
    return;
  } // if next game started but its still on out
  const newForTeam = forTeam == 1 ? 2 : 1;
  game.animation = true; // when giving out to other team, ball is moved, that can evoke game.inPlay = true and double-activate throwin (new throwin for opposite team and again the same team, as it will detect the ball moving)
  throwIn(game, newForTeam, pos);
};

// Clamps a set-piece spot to the nearest point inside the pitch. A foul can be
// recorded outside the field (e.g. a keeper fouled inside their own goal); taking
// the free kick from behind the goal line would let the clearance cross the line
// and count as a goal, so the ball is placed just inside the nearest edge instead.
const clampToPitch = (pos: { x: number; y: number }) => ({
  x: Math.max(-(mapBounds.x - setPieceFieldMargin), Math.min(mapBounds.x - setPieceFieldMargin, pos.x)),
  y: Math.max(-(mapBounds.y - setPieceFieldMargin), Math.min(mapBounds.y - setPieceFieldMargin, pos.y)),
});

export const freeKick = async (
  game: Game,
  forTeam: TeamID,
  pos: { x: number; y: number },
) => {
  pos = clampToPitch(pos); // never place the ball outside the pitch / behind the goal line
  announceCards(game);
  // A claimed foul can SUPERSEDE a pending throw-in / corner / goal kick, whose coroutine then
  // bails on the eventCounter change and never runs its own cleanup. Reset that restart's
  // leftovers first: the throw-in line discs, the corner blocker discs, and above all the
  // rewritten player collision groups — a throw-in leaves the non-throwing team on
  // `red | blue | c1`, which would make the free-kick circle block BOTH teams. Idempotent, so
  // this is a harmless re-assert for a normal in-play free kick.
  clearThrowInBlocks();
  clearCornerBlocks();
  clearGoalKickBlocks();
  game.eventCounter += 1;
  if (forTeam === 1 || forTeam === 2)
    game.lastSetPiece = { type: "freeKick", team: forTeam, takerId: null };
  game.awaitingKickTeam = forTeam === 1 || forTeam === 2 ? forTeam : null; // last-play rule
  game.outSetPiece = null; // a foul free kick supersedes any pending out-of-play restart
  game.rotateNextKick = true; // R20: free kicks now use the "quicker" ball (only the taker's first kick); set before throwRealBall (now synchronous)
  const savedEventCounter = game.eventCounter;
  // Only the team awarded the free kick may take it (rejectSetPieceKick). The un-kickable arm
  // below already stops a HELD button insta-taking it; this stops the OTHER team taking it at all.
  if (forTeam === 1 || forTeam === 2)
    game.setPieceFor = { team: forTeam, x: pos.x, y: pos.y };
  throwRealBall(game, forTeam, pos, savedEventCounter);
  // Pause pulse AFTER the ball placement: a freeze-and-resume that forces every client to
  // re-sync, so the ball shows at the spot straight away.
  pausePulse(); // no des-pausa si un admin pausó a mano (src/pause.ts)
  // Un-kickable arm (mirrors lockPenaltyBall): a held kick button — e.g. left over from
  // claiming the foul — can't insta-take the free kick. The ball stays solid (players still
  // collide) but not kickable for freeKickArmMs, then re-arms. It can't move while un-kickable,
  // so handleBallInPlay won't fire early.
  const CF = room.CollisionFlags;
  room.setDiscProperties(0, { cGroup: CF.ball | CF.score });
  setTimeout(() => {
    if (game.stopped || game.eventCounter !== savedEventCounter || game.inPlay) return;
    room.setDiscProperties(0, { cGroup: CF.ball | CF.kick | CF.score });
  }, freeKickArmMs);
  const blockerId = forTeam == 1 ? 2 : 1;
  const notBlockerId = forTeam == 1 ? 1 : 2;
  const defMoveDirection = forTeam == 1 ? 1 : -1;
  // Defenders: the same loose, random goal-side push as always — made SAFE (freeKickPlacement.ts):
  // never inside the force field (the disc placed just below would shove them into tight spots),
  // never behind the goal line / by the posts / against a touchline, never on top of another player.
  const defenders: { id: number; x: number; y: number }[] = [];
  const attackers: { x: number; y: number }[] = [];
  for (const p of room.getPlayerList()) {
    if (p.team !== 1 && p.team !== 2) continue;
    const d = room.getPlayerDiscProperties(p.id);
    if (!d) continue;
    if (p.team !== forTeam) defenders.push({ id: p.id, x: d.x, y: d.y });
    else attackers.push({ x: d.x, y: d.y });
  }
  for (const [id, t] of placeFreeKickDefenders(pos, defMoveDirection, defenders, attackers)) {
    // Zero the speed too: a defender still running could otherwise carry straight into the circle.
    room.setPlayerDiscProperties(id, { x: t.x, y: t.y, xspeed: 0, yspeed: 0 });
  }

  room.setDiscProperties(blockerId, { ...pos, radius: freeKickBlockRadius });
  room.setDiscProperties(notBlockerId, { x: 500, y: 1200 });
  room
    .getPlayerList()
    .filter((p) => p.team != 0)
    .forEach((p) => {
      room.setPlayerDiscProperties(p.id, { invMass: 1000000 });
    });
  await sleep(100);

  const r = await blink(game, savedEventCounter, forTeam, false); // free kick: no flicker (timeout only drops the force field)
  if (r) {
    return;
  }

  clearCornerBlocks();
  // Same as the corner: the force field is gone, so the free kick is no longer exclusive.
  if (game.eventCounter === savedEventCounter) game.setPieceFor = null;
};

/* THE SET PIECE BELONGS TO ONE TEAM — enforce it on the KICK, not just physically.
 *
 * Haxball's `kick` collision flag is global: any player within kick range of a disc carrying it
 * can kick it, and there is no per-team gate (HAXBALL_DOCS, Collision Flags → kick). Every restart
 * below only kept opponents away PHYSICALLY — barriers, blocker discs, `invMass: 1000000` — and
 * those all have gaps. A throw-in is the clearest: the ball is placed exactly where it crossed the
 * sideline, i.e. right next to whoever just booted it out, and the defenders' "move back from the
 * line" only fires for someone ALREADY past ±450. So the player who conceded the throw stands a few
 * units from the ball, holds the kick button, and takes the opponents' restart for them — which is
 * exactly the reported bug (and it applies to corners, goal kicks and free kicks the same way).
 *
 * Freezing a player does NOT stop them kicking: invMass governs movement, not the kick input.
 *
 * So this is the authoritative gate. onPlayerBallKick runs AFTER onGameTick (same ordering the
 * penalty eject relies on), so putting the ball back at its spot with zero velocity here means the
 * NEXT tick's handleBallInPlay sees a stationary ball and the restart simply stays pending — the
 * kick is undone rather than merely ignored. Returns true when the kick was rejected.
 */
export const rejectSetPieceKick = (game: Game, p: PlayerObject): boolean => {
  const sp = game.setPieceFor;
  // Only while the restart is still pending: once the ball is in play (or an animation is moving
  // it) anybody may kick it, which is ordinary football.
  if (!sp || game.inPlay || game.animation) return false;
  // Not keyed on `penaltyPin` because it isn't needed: penalty() already clears the entitlement,
  // and no other restart can be awarded while an in-match penalty is pending — a foul claim is
  // refused while penaltyPin is set (superpower.ts), and every other restart needs the ball in play.
  if (p.team === sp.team) return false; // the team that was awarded it — carry on
  room.setDiscProperties(0, {
    x: sp.x,
    y: sp.y,
    xspeed: 0,
    yspeed: 0,
    xgravity: 0,
    ygravity: 0,
  });
  // Say why, ONCE per restart: a held kick button re-fires every couple of frames, so without the
  // latch this would flood the offender's chat.
  if (!sp.warned) {
    sp.warned = true;
    sendReminder("Esa pelota la ejecuta el otro equipo.", p);
  }
  return true;
};

// A kick from a button held since the ball was placed (throwRealBall) doesn't take the restart, whoever's
// it is: the ball goes back to its spot like a wrong-team kick, and the restart stays pending. A penalty
// needs nothing put back — its heavy ball barely moves until unlockPenaltyBall ejects it, so skipping
// the eject is enough.
export const rejectHeldKick = (game: Game, p: PlayerObject): boolean => {
  if (game.inPlay || game.animation || !toAug(p).heldThroughRestart) return false;
  if (game.penaltyPin) return true;
  const sp = game.setPieceFor;
  if (!sp) return false;
  room.setDiscProperties(0, { x: sp.x, y: sp.y, xspeed: 0, yspeed: 0, xgravity: 0, ygravity: 0 });
  return true;
};

/* IN-MATCH PENALTY ROLES. penalty() picks one taker and one keeper and never looks again, and with
 * everybody else held out of the box (c0), losing either one broke the penalty: no keeper → an empty
 * goal; no taker → nobody could reach the ball. So the roles are tracked (game.penaltyRoles) and handed
 * on to the nearest team-mate when either one leaves (coverPenaltyRole).
 */
type PenaltyRole = "taker" | "keeper";

export const penaltyRoleOf = (game: Game, id: number): PenaltyRole | null => {
  const r = game.penaltyPin ? game.penaltyRoles : null;
  if (!r) return null;
  return r.keeperId === id ? "keeper" : r.takerId === id ? "taker" : null;
};

export const passPenaltyRole = (game: Game, fromId: number, toId: number) => {
  const r = game.penaltyRoles;
  if (!r) return;
  if (r.keeperId === fromId) r.keeperId = toId;
  if (r.takerId === fromId) r.takerId = toId;
};

// The spot and disc properties that put a player INTO a role — the same ones penalty() uses. The
// keeper stands on his goal line (x fixed, y taken from the outgoing keeper within the goal mouth) with
// his normal mass back so he can dive, colliding with the net joints (c2). The taker keeps his team's
// plain collision so he can move inside the box; his spot is the outgoing taker's, or behind the ball.
const penaltyRoleEntry = (
  game: Game,
  team: 1 | 2,
  role: PenaltyRole,
  spot?: { x: number; y: number } | null,
): { x: number; y: number; extra: Partial<DiscPropertiesObject> } => {
  const CF = room.CollisionFlags;
  const pin = game.penaltyPin!;
  const s = Math.sign(pin.x);
  const own = team === 1 ? CF.red : CF.blue;
  if (role === "keeper") {
    const y = Math.max(-goals.y, Math.min(goals.y, spot?.y ?? pin.y));
    return { x: (mapBounds.x + 15) * s, y, extra: { invMass: defaults.invMass, cGroup: own | CF.c2 } };
  }
  return {
    x: spot?.x ?? pin.x - s * 21,
    y: spot?.y ?? pin.y,
    extra: { invMass: 1000000, cGroup: own },
  };
};

// The taker or keeper left: move the nearest team-mate into the role, so the goal is never left
// empty and somebody can still take the kick.
export const coverPenaltyRole = (game: Game, leaverId: number, team: 1 | 2) => {
  const role = penaltyRoleOf(game, leaverId);
  if (!role) return;
  const r = game.penaltyRoles!;
  const target = penaltyRoleEntry(game, team, role);
  const otherRole = role === "keeper" ? r.takerId : r.keeperId;
  let best: PlayerObject | null = null;
  let bestD = Infinity;
  for (const a of players) {
    // The augmented team (optimistic) — a player benched this very tick still reads as on the pitch
    // in getPlayerList(). Never the leaver, a sent-off one, or the other role's holder.
    if (a.team !== team || a.id === leaverId || a.id === otherRole) continue;
    if (a.cardsAnnounced >= 2 || a.foulsMeter >= 2) continue;
    const d = room.getPlayerDiscProperties(a.id);
    if (!d) continue;
    const dist = Math.hypot(d.x - target.x, d.y - target.y);
    if (dist < bestD) {
      bestD = dist;
      best = room.getPlayer(a.id);
    }
  }
  if (!best) {
    // Nobody left on that side at all: the role is simply vacant (nothing more we can do).
    if (role === "keeper") r.keeperId = null;
    else r.takerId = null;
    return;
  }
  room.setPlayerDiscProperties(best.id, { x: target.x, y: target.y, xspeed: 0, yspeed: 0, ...target.extra });
  passPenaltyRole(game, leaverId, best.id);
  sendMessage(
    role === "keeper"
      ? `🧤 ${best.name} va al arco para el penal.`
      : `⚽ ${best.name} va a patear el penal.`,
  );
};

export const handleBallInPlay = async (game: Game) => {
  if (game.animation) {
    return;
  }
  const props = room.getDiscProperties(0);
  if (Math.abs(props.xspeed) > 0.1 || Math.abs(props.yspeed) > 0.1) {
    game.inPlay = true;
    game.awaitingKickTeam = null; // the pending set piece was just taken
    game.setPieceFor = null; // ...so it's a normal ball again — anyone may play it
    game.outSetPiece = null; // the out-of-play restart was taken — no longer cancellable
    room
      .getPlayerList()
      .forEach((p) =>
        room.setPlayerDiscProperties(p.id, { invMass: defaults.invMass }),
      );
    // R20: once the set piece is taken, the ball reverts to normal mass (the
    // "quicker" ball is only the taker's first kick) and is always white.
    room.setDiscProperties(0, {
      invMass: defaults.ballInvMass,
      color: colors.white,
    });
    clearThrowInBlocks();
    clearCornerBlocks();
    clearGoalKickBlocks();
  }
};

export const clearThrowInBlocks = () => {
  room
    .getPlayerList()
    .filter((p) => p.team != 0)
    .forEach((p) => {
      if (p.team == 1) {
        room.setPlayerDiscProperties(p.id, { cGroup: room.CollisionFlags.red });
      } else if (p.team == 2) {
        room.setPlayerDiscProperties(p.id, {
          cGroup: room.CollisionFlags.blue,
        });
      }
    });
  room.setDiscProperties(17, { x: -1149 });
  room.setDiscProperties(19, { x: -1149 });
  room.setDiscProperties(21, { x: -1149 });
  room.setDiscProperties(23, { x: -1149 });
};

export const clearCornerBlocks = () => {
  room.setDiscProperties(1, { x: -400, y: 1600 });
  room.setDiscProperties(2, { x: 400, y: 1600 });
};

export const clearGoalKickBlocks = () => {
  room
    .getPlayerList()
    .filter((p) => p.team != 0)
    .forEach((p) => {
      if (p.team == 1) {
        room.setPlayerDiscProperties(p.id, { cGroup: room.CollisionFlags.red });
      } else if (p.team == 2) {
        room.setPlayerDiscProperties(p.id, {
          cGroup: room.CollisionFlags.blue,
        });
      }
    });
};

const throwFakeBall = async (ball: DiscPropertiesObject) => {
  let oldRadius = ball.radius;
  room.setDiscProperties(secondBallId, {
    x: ball.x + ball.xspeed,
    y: ball.y + ball.yspeed,
    xspeed: ball.xspeed,
    yspeed: ball.yspeed,
    radius: oldRadius,
  });
  for (let i = 0; i < 100; i++) {
    if (!room.getScores()) {
      return;
    }
    room.setDiscProperties(secondBallId, { radius: oldRadius });
    if (i > 40) {
      if (oldRadius < 0.4) {
        room.setDiscProperties(secondBallId, { radius: 0 });
        return;
      }
      oldRadius -= 0.4;
    }
    await sleep(30);
  }
};

export const throwRealBall = async (
  game: Game,
  forTeam: TeamID,
  toPos: { x: number; y: number },
  evCounter: number,
) => {
  if (game.stopped || game.eventCounter != evCounter) {
    return;
  }
  game.animation = true;
  game.inPlay = false;
  const now = Date.now();
  room.getPlayerList().filter(p => p.team != 0).forEach(p => {
    const a = toAug(p);
    // NOTHING CARRIED OVER INTO THE RESTART. A player still holding X when the ball lands at his feet
    // took the restart in that same instant — the throw-in or goal kick "executed itself". His held kick
    // can't take it now (rejectHeldKick, until he lets go), and a dash still running stops dead where it
    // is instead of carrying him into the ball.
    const d = room.getPlayerDiscProperties(p.id);
    a.heldThroughRestart = !!d && d.damping === defaults.kickingDamping;
    if (a.sliding && d) room.setPlayerDiscProperties(p.id, { xspeed: 0, yspeed: 0, xgravity: 0, ygravity: 0 });
    // A player in the middle of CLAIMING A FOUL keeps his hold. `activation` is also the foul-claim
    // counter (superpower.ts: ~0.8s of holding X inside a 2.6s window), and zeroing it here meant a
    // foul whose ball then went out late in the window could never be claimed, however long you
    // held — a player reported exactly that. The claim may override this restart anyway.
    if (a.canCallFoulUntil > now) return;
    a.activation = 0; // dont get stuck with superpower on out
  })
  game.ballRotation = { x: 0, y: 0, power: 0 };

  // R20/note 10: no fly-in animation — the ball is placed at its spot instantly,
  // ready to be played. (The fly-OUT, throwFakeBall, still runs when the ball
  // leaves the pitch.) Because placement is now synchronous, the caller must set
  // `game.rotateNextKick` BEFORE calling throwRealBall so this toMass reads right.
  const toMass = game.rotateNextKick
    ? defaults.ballInvMass + 0.68
    : defaults.ballInvMass;
  room.setDiscProperties(0, {
    x: toPos.x,
    y: toPos.y,
    xspeed: 0,
    yspeed: 0,
    xgravity: 0,
    ygravity: 0,
    radius: defaults.ballRadius,
    cMask: room.CollisionFlags.all,
    cGroup:
      room.CollisionFlags.ball |
      room.CollisionFlags.kick |
      room.CollisionFlags.score,
    invMass: defaults.ballInvMass,
  });
  game.animation = false;
  // allow fast pass during first second, then set mass for long pass
  await sleep(1000);
  if (
    !game.stopped &&
    evCounter == game.eventCounter &&
    !game.inPlay &&
    !game.penaltyPin // don't undo a penalty ball's immovable mass (lockPenaltyBall)
  ) {
    // R20: "quicker" (lighter) ball for the taker's kick only — reset to normal
    // on inPlay (handleBallInPlay). No colour tint: the ball is always white (note 1).
    room.setDiscProperties(0, { invMass: toMass });
  }
};

// Penalty ball lock. The ball is made nearly IMMOVABLE (tiny invMass) and left as a SOLID
// obstacle (full `ball` collision), so the taker is physically STOPPED by it and can't push or
// dribble it off the spot — no per-tick pin (that stuttered and could clobber the kick). A
// short grace where the `kick` flag is off makes it un-kickable, so a held kick-button (e.g.
// from claiming a foul) can't insta-shoot. A kick on a heavy ball moves it ~0, so
// onPlayerBallKick → unlockPenaltyBall EJECTS it manually (fixed speed) — which runs AFTER
// onGameTick, so nothing fights it. `game.penaltyPin` just marks the spot + "locked".
export const lockPenaltyBall = async (
  game: Game,
  spot: { x: number; y: number },
  ev: number,
) => {
  const CF = room.CollisionFlags;
  game.penaltyPin = { x: spot.x, y: spot.y };
  room.setDiscProperties(0, {
    x: spot.x,
    y: spot.y,
    xspeed: 0,
    yspeed: 0,
    xgravity: 0,
    ygravity: 0,
    invMass: penaltyBallInvMass, // ~immovable: bodies can't shove it
    cGroup: CF.ball | CF.score, // solid (taker collides/stops) but NOT kickable during the grace
    cMask: CF.all,
  });
  await sleep(penaltyArmMs);
  if (game.stopped || game.eventCounter !== ev || !game.penaltyPin) return;
  room.setDiscProperties(0, { cGroup: CF.ball | CF.kick | CF.score }); // armed: kickable (still heavy)
};

// The taker kicked → eject the (heavy) ball manually so it actually flies: restore normal mass
// + full collision and launch it from the kicker THROUGH the spot at a fixed, slightly-powered
// speed (the taker aims by their approach angle). Called from onPlayerBallKick with the kicker;
// called without one as cleanup (abandoned penalty) — then just restore a normal ball. No-op
// when nothing is locked.
export const unlockPenaltyBall = (game: Game, kicker?: PlayerObject) => {
  if (!game.penaltyPin) return;
  const spot = game.penaltyPin;
  game.penaltyPin = null;
  game.penaltyRoles = null; // taken or timed out: nobody holds a penalty role any more
  const CF = room.CollisionFlags;
  const base = {
    invMass: defaults.ballInvMass,
    cGroup: CF.ball | CF.kick | CF.score,
    xgravity: 0,
    ygravity: 0,
  };
  const kp = kicker ? room.getPlayerDiscProperties(kicker.id) : null;
  if (kp) {
    let dx = spot.x - kp.x;
    let dy = spot.y - kp.y; // kicker → ball = shot direction
    const d = Math.hypot(dx, dy) || 1;
    room.setDiscProperties(0, {
      ...base,
      xspeed: (dx / d) * penaltyKickSpeed,
      yspeed: (dy / d) * penaltyKickSpeed,
    });
  } else {
    room.setDiscProperties(0, base);
  }
};

export const penalty = async (
  game: Game,
  forTeam: TeamID,
  fouledAt: { x: number; y: number },
) => {
  const pos = { x: Math.sign(fouledAt.x) * penaltyPoint.x, y: penaltyPoint.y };
  announceCards(game);
  // As in freeKick: a claimed penalty can supersede a pending throw-in / corner / goal kick, so
  // clear that restart's leftovers BEFORE this one's own writes below (the box collision groups
  // and the taker/keeper placement). Note penalty never parks the corner blocker discs itself,
  // so without this a penalty over a corner strands its radius-420 circle on the pitch.
  clearThrowInBlocks();
  clearCornerBlocks();
  clearGoalKickBlocks();
  const oppTeam = forTeam == 1 ? 2 : 1;
  // Taker: the attacker nearest the penalty spot. Keeper: the defender nearest his own goal. A player
  // with a red pending (foulsMeter ≥ 2 — announceCards above is about to send him off) takes neither.
  const eligible = (team: TeamID) =>
    room.getPlayerList().filter((p) => p.team == team && toAug(p).foulsMeter < 2);
  const nearestTo = (list: PlayerObject[], x: number, y: number) =>
    list.reduce<PlayerObject | undefined>(
      (best, p) =>
        !best ||
        Math.hypot(p.position.x - x, p.position.y - y) <
          Math.hypot(best.position.x - x, best.position.y - y)
          ? p
          : best,
      undefined,
    );
  const shooter = nearestTo(eligible(forTeam), pos.x, pos.y);
  const gk = nearestTo(eligible(oppTeam), Math.sign(pos.x) * mapBounds.x, 0);
  // Remember who holds the two roles: if either leaves before the kick, the nearest team-mate takes
  // the role over (coverPenaltyRole) instead of leaving an empty goal.
  game.penaltyRoles = { takerId: shooter?.id ?? null, keeperId: gk?.id ?? null };
  game.eventCounter += 1;
  game.lastSetPiece = null; // a penalty is its own set piece, not a corner/free-kick chain
  game.awaitingKickTeam = forTeam === 1 || forTeam === 2 ? forTeam : null; // last-play rule
  game.outSetPiece = null; // a foul penalty supersedes any pending out-of-play restart
  // A penalty has its own exclusivity machinery (lockPenaltyBall's un-kickable grace + the taker
  // placed on the spot, everyone else behind the box line) and unlockPenaltyBall EJECTS the ball
  // from the kicker — rejectSetPieceKick putting it back would fight that. Also drops any
  // entitlement left over from the restart this penalty just superseded.
  game.setPieceFor = null;
  game.rotateNextKick = true; // R20: quicker ball; set before throwRealBall (now synchronous)
  const savedEventCounter = game.eventCounter;
  throwRealBall(game, forTeam, pos, savedEventCounter);
  // Pin the ball at the spot (no body-push, grace before kickable) BEFORE placing the
  // overlapping taker, so it stays exactly on the spot and a held-X can't insta-shoot.
  lockPenaltyBall(game, pos, savedEventCounter);
  room
    .getPlayerList()
    .filter((p) => p.team != 0)
    .forEach((p) => {
      room.setPlayerDiscProperties(p.id, {
        invMass: 1000000,
        xspeed: 0,
        yspeed: 0,
      });
    });
  pausePulse(); // no des-pausa si un admin pausó a mano (src/pause.ts)
  room
    .getPlayerList()
    .filter((p) => p.team != 0 && p.id != gk?.id && p.id != shooter?.id)
    .forEach((p) => {
      // Collide with Box' joints
      room.setPlayerDiscProperties(p.id, {
        cGroup:
          room.CollisionFlags.red |
          room.CollisionFlags.blue |
          room.CollisionFlags.c0,
      });
      // Move back from the line
      if (
        Math.sign(pos.x) * p.position.x > BOX_LIMIT_X &&
        p.position.y > -BOX_HALF_Y &&
        p.position.y < BOX_HALF_Y
      ) {
        room.setPlayerDiscProperties(p.id, { x: Math.sign(pos.x) * BOX_KEEP_X });
      }
    });
  if (shooter) {
    // Just behind the ball, barely touching (player+ball radii ≈ 21.6) so the now-immovable
    // ball doesn't shove the frozen taker back — still within kick range to strike it.
    room.setPlayerDiscProperties(shooter.id, {
      x: pos.x - Math.sign(pos.x) * 21,
      y: pos.y,
    });
  }
  if (gk) {
    const defCf =
      gk.team == 1 ? room.CollisionFlags.red : room.CollisionFlags.blue;
    const toSet = {
      x: (mapBounds.x + 15) * Math.sign(pos.x),
      y: pos.y,
      // Give the keeper his normal mass back (the freeze-all above set 1e6): so he can move
      // and DASH to save the penalty (normal dash + cooldown via checkAllX).
      invMass: defaults.invMass,
      cGroup: defCf | room.CollisionFlags.c2,
    };
    room.setPlayerDiscProperties(gk.id, toSet);
  }

  await sleep(100);

  const r = await blink(game, savedEventCounter, forTeam, false); // penalty: no flicker
  if (r) {
    return; // taken / superseded — onPlayerBallKick already restored the ball's collision
  }
  clearGoalKickBlocks();
  unlockPenaltyBall(game); // not taken in time → restore a normal ball so play can resume
};
