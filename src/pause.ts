import { room } from "..";

// ── Human pause vs script pause ──────────────────────────────────────────────────────────────
// The script pauses the game itself as a TOOL: out-of-play and offside do a `pauseGame(true)`
// immediately followed by `pauseGame(false)` — a "pulse" that forces clients to freeze and
// re-sync so the ball lands at the right spot (see the comment in out.ts freeKick).
//
// That was harmless while nobody could pause by hand. But room admins can pause, and the out
// sequence has `await sleep(...)` windows before its pulse. So an admin pausing while the ball is
// going out would have their pause LIFTED a moment later by the script's pulse — the game
// restarting under them, in the middle of a match they were deliberately stopping.
//
// The fix is to know WHO paused. Haxball passes `byPlayer` on onGamePause/onGameUnpause: null
// when the script did it, a player when a human clicked. While a human pause is in effect the
// script simply does not unpause. Everything else in the out sequence still runs (the ball is
// placed, disc properties set), so when the admin unpauses, play resumes with the free kick or
// throw-in already set up — exactly "resume with the out-ball done".

let pausedByHuman: string | null = null;

export const humanPaused = () => pausedByHuman !== null;
export const humanPauserName = () => pausedByHuman;

// Wired to room.onGamePause / onGameUnpause in index.ts.
export const notePause = (byPlayer: { name: string } | null) => {
  if (byPlayer) pausedByHuman = byPlayer.name;
};
export const noteUnpause = (byPlayer: { name: string } | null) => {
  // A human unpause always clears it. A SCRIPT unpause reaching here while a human pause is
  // active would mean the guard below was bypassed somewhere — clear it anyway rather than
  // leave the flag stuck, which would stop the script unpausing for the rest of the match.
  pausedByHuman = null;
};

// Belt and braces: a pause cannot survive the match it was made in. Called from
// onGameStart/onGameStop so a missed event can never wedge the flag on permanently — the failure
// mode of a stuck flag (script never unpauses again) is far worse than a lost pause.
export const clearPauseState = () => {
  pausedByHuman = null;
};

// The freeze-frame pulse the script uses to force a client re-sync. Unpauses ONLY if a human
// isn't holding the game paused.
export const pausePulse = () => {
  room.pauseGame(true);
  if (!humanPaused()) room.pauseGame(false);
};

// For the places that hold a real freeze frame (offside) rather than pulsing: resume, unless a
// human wants the game stopped.
export const scriptUnpause = () => {
  if (!humanPaused()) room.pauseGame(false);
};
