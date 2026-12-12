import { room, Game } from "..";
import { writeBallRotation } from "./superpower";
import { curveKickPhase } from "./settings";

export const applyRotation = (game: Game, p: PlayerObject) => {
  const props = room.getPlayerDiscProperties(p.id);
  const spMagnitude = Math.sqrt(props.xspeed ** 2 + props.yspeed ** 2);
  const vecXsp = props.xspeed / spMagnitude;
  const vecYsp = props.yspeed / spMagnitude;

  game.ballRotation = {
    x: -vecXsp,
    y: -vecYsp,
    power: spMagnitude ** 0.5 * 4,
  };
  if (game.rotateNextKick) {
    game.ballRotation = {
      x: -vecXsp,
      y: -vecYsp,
      power: spMagnitude ** 0.5 * 11,
    };
  }
  game.rotateNextKick = false;
  // Restart the decay schedule (onGameTick): every kick's curve decays at the same ticks after it (settings.ts).
  game.curveTick = curveKickPhase;
  // Apply the fresh curve on the kick tick itself; the 7-tick batch (rotateBall) then
  // keeps re-writing and decaying it as before. A stationary kicker yields power 0, so
  // this just zeroes the gravity (the NaN direction components are never written).
  writeBallRotation(game);
};
