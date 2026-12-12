import { room, Game, game, players } from "../index";
import { regularTimeSec } from "./settings";
import { sendMessage, sendImportant } from "./message";
import { isPenalty, showCardsAtWhistle } from "./foul";
import { awardPenalty } from "./superpower";
import { lastPlayPenaltyVictim } from "./lastPlay";

// Team display names for referee messages.
export const teamName = (t: 1 | 2) => (t === 1 ? "Rojo" : "Azul");

// End the match: announce the result and stop the game. `winner` overrides the score (a forfeit
// after red cards). Callers set game.concluding = true first, so this runs once per match.
export const endMatch = (scores: ScoresObject, winner?: 1 | 2) => {
  const result =
    winner != null
      ? `🏁 Final: gana ${teamName(winner)} por abandono (${scores.red}-${scores.blue}).`
      : scores.red === scores.blue
        ? `🏁 Final: empate ${scores.red}-${scores.blue}.`
        : `🏁 Final: gana ${teamName(scores.red > scores.blue ? 1 : 2)} ${scores.red}-${scores.blue}.`;
  sendImportant(result);
  if (game) game.concluding = true;
  room.stopGame();
};

// The match clock. Called every tick from index.ts onGameTick. Accumulates out-of-play time during
// regular time, announces added time, then ends the match (endMatch) at the next ball-out /
// halfway-line crossing once the added time is used up.
export const updateMatchClock = (g: Game) => {
  if (g.concluding || g.stopped) return;
  const sc = room.getScores();
  if (!sc) return;
  const fullTime = regularTimeSec;
  const now = sc.time;
  if (g.lastClockSec != null && !g.inPlay) {
    g.outOfPlaySec += now - g.lastClockSec;
  }
  g.lastClockSec = now;

  const winning = (t: 1 | 2) =>
    (t === 1 ? sc.red : sc.blue) > (t === 1 ? sc.blue : sc.red);

  if (g.matchPhase === "regular") {
    if (now >= fullTime) {
      g.matchPhase = "added";
      g.addedTimeSec = Math.round(g.outOfPlaySec * 0.4); // 2/5 of the out-of-play time
      sendMessage(
        `⏱️ Tiempo reglamentario cumplido. Tiempo⁠​⁠ agregado: ${g.addedTimeSec}s.`,
      );
    }
  } else if (g.matchPhase === "added") {
    if (now >= fullTime + g.addedTimeSec) {
      g.matchPhase = "ending";
      sendMessage("⏱️ Tiempo cumplido.");
      // Decide the ONE last-play grant HERE, at the instant time expires: grant it ONLY if a
      // set piece is being taken RIGHT NOW — the ball is out with a pending throw-in / corner /
      // free kick for a LOSING or DRAWING team (a winning team's dead ball, a goal kick, or
      // open play don't qualify). If the ball is IN PLAY at time-up there is NO bonus: the
      // match ends at the next stoppage (ball out or halfway-line crossing). Anything that
      // goes out AFTER time-up no longer earns a last play.
      // A PENALTY is always taken, whoever is winning (below, in "ending").
      const team = g.awaitingKickTeam;
      if (!g.inPlay && team != null && !winning(team) && !g.penaltyPin) {
        g.finalPlayState = "granted";
        sendMessage(`⏱️ Última jugada: ${teamName(team)} ejecuta la pelota parada.`);
      }
    }
  } else {
    // ending: end at the next stoppage (ball out / halfway-line crossing). The only exception
    // is a last-play set piece that was already GRANTED at time-up (above) — play it out and
    // end at its next stoppage.
    const ball = room.getBallPosition();
    const ballX = ball ? ball.x : 0;
    const crossedMid = g.inPlay && g.lastBallX != null && g.lastBallX * ballX < 0;
    const finish = () => {
      // Cards still waiting for a stoppage are shown at the whistle (foul.ts showCardsAtWhistle).
      // A red that leaves a side with nobody has then already decided the match as a forfeit.
      showCardsAtWhistle(g);
      if (g.concluding) return;
      g.concluding = true;
      endMatch(sc);
    };

    // A PENALTY IS THE LAST PLAY. Time up ended the match at the next stoppage, and a penalty IS a
    // stoppage: one called after time up was never taken, and a box foul still being claimed was cut
    // short by the ball going out or crossing the halfway line. Now a penalty pending — called before or
    // after time up, for either team — is granted and played out to the next stoppage like any last
    // play.
    //
    // NO CLAIM NEEDED ON THE LAST PLAY: a box foul after time up used to wait for the victim to hold X and claim
    // it — while the save, the rebound and the ball going out ended the match first. Now the referee gives it
    // himself, without the claim: the penalty is the last play. Only one: a foul after the last-play penalty isn't
    // another. ...BUT ONLY AT THE STOPPAGE: the advantage still applies. The foul doesn't stop the play; when the
    // ball goes out or crosses the halfway line (what would end the match), the penalty is given INSTEAD of the end
    // if the foul's claim window is still open. Window gone by then → the match ends as usual.
    const lastPlayPenalty = (): boolean => {
      const victim = lastPlayPenaltyVictim(players, Date.now(), g.lastPlayPenalty, isPenalty, (p) => !!room.getPlayer(p.id));
      if (!victim) return false;
      sendMessage(victim.fouledBy ? `⏱️ Falta de ${victim.fouledBy} a ${victim.name} en el área: penal.` : `⏱️ Falta a ${victim.name} en el área: penal.`);
      if (!g.inPlay) g.animation = false; // the ball went out: the penalty supersedes that restart
      awardPenalty(g, victim);
      return true; // next tick grants it as the last play (below)
    };
    if (g.finalPlayState !== "granted") {
      if (g.penaltyPin && g.awaitingKickTeam) {
        g.finalPlayState = "granted";
        g.lastPlayPenalty = true;
        sendMessage(`⏱️ Última jugada: penal para ${teamName(g.awaitingKickTeam)}.`);
        return;
      }
    }

    if (g.finalPlayState === "none") {
      // No last play was granted → end at the next stoppage (ball out OR mid-line cross), unless a box foul's
      // window is still open: then that stoppage is the penalty.
      if (crossedMid || !g.inPlay) {
        if (lastPlayPenalty()) return;
        finish();
        return;
      }
    } else if (g.finalPlayState === "granted") {
      // Waiting for the granted set piece to be taken (ball still out) — once it's live,
      // end at its next stoppage.
      if (g.inPlay) g.finalPlayState = "live";
    } else {
      // "live": the granted play is on — end at its next stoppage (or, the same, give the box foul still open).
      if (!g.inPlay || crossedMid) {
        if (lastPlayPenalty()) return;
        finish();
        return;
      }
    }
    g.lastBallX = ballX;
  }
};
