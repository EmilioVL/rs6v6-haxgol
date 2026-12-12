import { Game, room } from "../index";
import { PlayerAugmented } from "../index";
import { sendMessage } from "./message";
import { sleep } from "./utils";
import { offsideDiscs, mapBounds, defaults, offsideDefaults } from "./settings";
import { freeKick } from "./out";
import config from "../config";

// Offside is config-driven: config.ts `offside` overrides any subset of the
// settings defaults (`enabled`, `minPlayers`). Read once at load — config is static.
const offsideCfg = {
  ...offsideDefaults,
  ...(config.offside ?? {}),
};

export const handleLastTouch = async (game: Game, p: PlayerAugmented) => {
  if (game.inPlay) {
    if (game.skipOffsideCheck) {
      game.skipOffsideCheck = false;
    } else {
      checkOffside(game, p);
    }
  }
  savePositionsOnTouch(game);
  // Track the corner/free-kick taker: the first player to touch after the set piece is the taker;
  // once a second distinct player touches, the set piece is over, so drop the marker.
  const sp = game.lastSetPiece;
  if (sp && (p.team === 1 || p.team === 2)) {
    if (sp.takerId === null) sp.takerId = p.id;
    else if (sp.takerId !== p.id) game.lastSetPiece = null;
  }
  const ballPos = room.getBallPosition();
  if (!game.lastTouch || p.id !== game.lastTouch.byPlayer.id) {
    // The other team had it: the ball is won now (the clock of a counterattack, see foulContext.ts).
    if ((p.team === 1 || p.team === 2) && game.lastTouch && game.lastTouch.byPlayer.team !== p.team) {
      game.possessionWon = { team: p.team, at: Date.now() };
    }
    game.previousTouch = game.lastTouch;
    game.lastTouch = { byPlayer: p, x: ballPos.x, y: ballPos.y };
  }
};

const savePositionsOnTouch = (game: Game) => {
  const positions = room.getPlayerList().filter((p) => p.team != 0);
  game.positionsDuringPass = positions;
};

const checkOffside = async (game: Game, p: PlayerAugmented) => {
  if (!offsideCfg.enabled) {
    return; // offside disabled via config — no rule, no lines, no notice
  }
  const lt = game.lastTouch;
  const currentGameId = game.id;
  if (!lt) {
    return;
  }
  const kickTeam = lt?.byPlayer.team;
  if (kickTeam != p.team) {
    return;
  }
  if (p.id == lt?.byPlayer.id) {
    return;
  }
  const receiverDuringPass = game.positionsDuringPass.find(
    (pp) => pp.id == p.id,
  );
  if (!receiverDuringPass) {
    return;
  }
  const atkDirection = p.team == 1 ? 1 : -1;
  if (atkDirection * receiverDuringPass.position.x < 0) {
    return; // receiver in his starting half during pass
  }
  const receiverPosNow = room.getPlayerDiscProperties(p.id);
  const enemies = game.positionsDuringPass.filter((pp) => pp.team != kickTeam);
  const defenders = enemies.filter(
    (pp) =>
      atkDirection * pp.position.x >
      atkDirection * receiverDuringPass.position.x,
  );
  if (enemies.length < 1) {
    return;
  }
  // R17: offside iff fewer than `defenderRank` opponents are goal-side of the
  // receiver. defenderRank 1 = last defender (offside only with 0 ahead),
  // 2 = second-to-last (standard football). Configurable via config.offside.
  if (defenders.length >= offsideCfg.defenderRank) {
    return; // enough defenders goal-side of the receiver — onside
  }
  if (!game.inPlay) {
    return;
  }
  if (atkDirection * receiverDuringPass.position.x < atkDirection * lt.x) {
    return;
  }

  if (
    room.getPlayerList().filter((p) => p.team != 0).length <
    offsideCfg.minPlayers
  ) {
    sendMessage(
      `❌🚩 SIN OFFSIDE con ${offsideCfg.minPlayers - 1} jugadores o menos.`,
    );
    return;
  }

  // its offside
  game.inPlay = false;
  game.eventCounter += 1;
  sendMessage("🚩 ¡OFFSIDE!");
  const osPlace = receiverDuringPass.position;
  const allPosNow = room.getPlayerList().filter((p) => p.team != 0);
  const ballNow = room.getBallPosition();

  // Rewind and show lines
  game.positionsDuringPass.forEach((p) =>
    room.setPlayerDiscProperties(p.id, { ...p.position, xspeed: 0, yspeed: 0 }),
  );
  room.setDiscProperties(0, {
    x: lt.x,
    y: lt.y,
    xspeed: 0,
    yspeed: 0,
    ygravity: 0,
    xgravity: 0,
  });
  let colorOffsideDiscs = offsideDiscs.red;
  let colorLastDefDiscs = offsideDiscs.blue;
  if (lt.byPlayer.team == 2) {
    colorOffsideDiscs = offsideDiscs.blue;
    colorLastDefDiscs = offsideDiscs.red;
  }

  const enemiesWithBall = [
    ...enemies,
    { id: "ball", position: { x: lt.x, y: lt.y } },
  ];

  // The offside line sits at the `defenderRank`-th most advanced opponent (or the
  // ball, if it is further forward). Index clamped so an unusual rank / few
  // players can't run off the end of the array.
  const sortedByAdvance = enemiesWithBall.sort(
    (a, b) => atkDirection * b.position.x - atkDirection * a.position.x,
  );
  const lineIdx = Math.min(offsideCfg.defenderRank - 1, sortedByAdvance.length - 1);
  const offsideLine = sortedByAdvance[lineIdx];

  const lineRadius =
    offsideLine.id == "ball" ? defaults.ballRadius : defaults.playerRadius;

  room.setDiscProperties(colorOffsideDiscs[0], {
    x: osPlace.x + atkDirection * (defaults.playerRadius + 1),
    y: mapBounds.y + 100,
  });
  room.setDiscProperties(colorOffsideDiscs[1], {
    x: osPlace.x + atkDirection * (defaults.playerRadius + 1),
    y: -mapBounds.y - 100,
  });

  room.setDiscProperties(colorLastDefDiscs[0], {
    x: offsideLine.position.x + atkDirection * (lineRadius + 1),
    y: mapBounds.y + 100,
  });
  room.setDiscProperties(colorLastDefDiscs[1], {
    x: offsideLine.position.x + atkDirection * (lineRadius + 1),
    y: -mapBounds.y - 100,
  });
  //await sleep(100)
  room.pauseGame(true);
  await sleep(2000);
  room.pauseGame(false);
  //await sleep(3000);
  if (!room.getScores() || game.id != currentGameId) {
    return;
  }
  game.lastTouch = null;
  //await sleep(100);
  const toHide = [...colorOffsideDiscs, ...colorLastDefDiscs];
  toHide.forEach((dId) => {
    room.setDiscProperties(dId, { x: mapBounds.x + 300, y: mapBounds.y + 300 });
  });
  allPosNow.forEach((p) => room.setPlayerDiscProperties(p.id, p.position));
  room.setDiscProperties(0, ballNow);
  const freeKickForTeam = kickTeam == 1 ? 2 : 1;
  freeKick(game, freeKickForTeam, osPlace);
};
