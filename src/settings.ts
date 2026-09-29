import config from "../config";

export const mapBounds = { x: 1150, y: 610 };
export const goals = { y: 124 };
export const setPieceFieldMargin = 30; // when a foul is claimed from outside the pitch (e.g. a keeper fouled inside their own goal), the free kick is placed this many units inside the nearest field edge — never behind the goal line, where a clearance would cross the line and count as a goal.
export const box = { x: 840, y: 320 };
// Ball steady-state damping. MUST MATCH `ballPhysics.damping` in maps/rs5.hbs — the ball is reset to
// this after a powershot's extra drag. Roll distance scales as d/(1-d), so it's very sensitive:
// 0.989 → 90·v, 0.990 → 99·v, 0.9905 → 104·v, 0.991 → 110·v, 0.992 → 124·v. This is the dial for
// how far the ball slides along the pitch.
export const ballDamping = 0.9905;
// Chat colours for the room's own messages.
export const chatColors = {
  arbiter: 0xd6cedb, // referee/system messages ([Árbitro]) — light lavender-grey
  reminder: 0x8a8f94, // private game-mechanic reminders (no sender) — muted grey, meant to take little space
};
export const penaltyPoint = { x: 935, y: 0 };
// Penalty ball behaviour — see lockPenaltyBall (out.ts).
// The ball is made nearly IMMOVABLE (tiny invMass = very heavy) so bodies can't push/dribble it
// and the taker is physically stopped by it; a kick moves it 0, so we EJECT it manually in
// onPlayerBallKick at a fixed, slightly-powered speed. `penaltyArmMs` is a grace after placement
// where it isn't kickable, so a held kick-button (e.g. from claiming a foul) can't insta-shoot.
export const penaltyArmMs = 800;
// Once a penalty is STRUCK, foul claims are HELD for this long so nothing interrupts the shot (a claim
// used to teleport the ball away with the pen still in flight). The claim isn't lost — a player holding
// X has it fire when this passes, and a goal ends the window early. Covers the ~215u to the goal line
// at penaltyKickSpeed plus a beat for the rebound.
export const penaltyShotClaimBlockMs = 2500;
export const penaltyBallInvMass = 0.0001; // ~immovable; restored to normal on the kick (eject)
export const penaltyKickSpeed = 8; // fixed eject speed of a taken penalty — quick, savable (tune to taste)
export const defaults = {
  invMass: 0.4,
  ballInvMass: 1.235,
  ballRadius: 7.6,
  playerRadius: 14,
  kickingDamping: 0.9649,
};
export const colors = {
  white: 0xffffff,
  red: 0xe07d6e,
  blue: 0x6e9ee0,
  powerball: 0xf5c28c,
};
export const powershot = {
  chargeTime: 2000, // ms of continuous ball contact required to charge a powershot
  // The boost: while a charged powershot is held the BALL's invMass is raised to
  // ballInvMass × this factor (syncPowershotBallMass). Kick Δv scales with the ball's
  // invMass, so the engine's own kick launches the bomba — and because invMass is synced
  // disc state, the kicker's client predicts the fast launch natively. This replaced the
  // old post-kick ×1.6 velocity rewrite, whose server correction arrived ~1 ping late and
  // made every powershot visibly start slow then speed up. ~1.7 ≈ the old 1.6× feel (the
  // kick component scales; the ball's incoming speed doesn't). Tune live.
  invMassFactor: 1.7,
  breakDistance: 4.5, // R18/note 3: extra centre-to-centre distance (beyond ball+player radii) the ball may drift before a charging/charged powershot breaks — a small grace so it isn't cancelled the instant contact is lost, but short enough that a player can deliberately cancel it to pass to a teammate
  // Powershot DRAG. The bomba keeps its full 1.7× punch off the foot, but while it's flying the
  // ball runs on this damping instead of the (looser) global `ballDamping`, so it decays like a
  // struck shot rather than sailing the length of the pitch. Without it the +16% roll from the
  // 0.9905 retune stacked on top of the 1.7× launch and the powershot was simply too far-reaching.
  // Lower = shorter range. Restored to `ballDamping` the moment the shot is spent (`dragEndSpeed`),
  // on any touch, or when the ball leaves play — see syncPowershotDrag / clearPowershotDrag.
  dragDamping: 0.989,
  dragEndSpeed: 2, // once the shot decays to this pace it's spent; normal damping resumes
};
// R19/note 2: activation the KICK button must charge (holding X, +6 per ~116ms
// tick-batch in checkAllX) before a slide fires. 36 ≈ ~0.8s hold — longer than the
// original 20 (which fired too early) but a touch sooner than the first pass's 46.
// Tunable.
export const slideChargeThreshold = 22;
// Dash/slide launch: the player's current velocity is multiplied by this when the slide
// fires (higher = a longer dash). The decel that brakes the dash is separate, so this is the
// main knob for dash DISTANCE — nudge it to lengthen/shorten the burst.
export const slideSpeedMultiplier = 3.3;
// Dash shot (applyDashShot in superpower.ts). On a real KICK (action button, from
// onPlayerBallKick — never a mere dash-into-ball bump) while moving faster than a normal
// run (only possible mid-dash), the EXCESS speed transfers to the ball, decomposed
// against the shot's outgoing line like a real football strike:
//   excess = playerSpeed − dashShotBaseSpeed  (the velocity fraction above a run)
//   excess ∥ shot → ball speed += dashShotPowerFactor × ∥   (power, aim preserved)
//   excess ⊥ shot → curve power += dashShotSpinFactor × ⊥   (spin, via ballRotation)
// dashShotBaseSpeed ≈ the max running speed (acceleration/(1−damping) = 0.097/0.035 ≈
// 2.77), so standing and normal-speed kicks are mathematically untouched — the boost
// only exists above run speed. Post-kick velocity write: on high ping the boost lands
// ~1 ping late (only the excess, far smaller than the old powershot ×1.6 artifact).
export const dashShotEnabled = true; // feature flag — false = every kick behaves exactly as before
export const dashShotBaseSpeed = 2.8;
export const dashShotPowerFactor = 1.0; // shot-aligned excess → extra ball speed (tune live)
export const dashShotSpinFactor = 2.5; // shot-perpendicular excess → extra curve power (tune live)
// How long the yellow-card 🟨 avatar stays on a booked player before reverting to no
// avatar. The red 🟥 avatar is NOT timed (the player is sent off). Tunable — long enough to
// register at the stoppage, short enough not to linger over the restart.
export const cardAvatarMs = 3000;
// Match duration. Haxball's built-in time/score limits are disabled (see index.ts); the match
// ends by our own clock (src/matchClock.ts): `regularTimeSec` of play (config.matchMinutes), then
// "added time" (2/5 of the seconds the ball was out of play during regular time), then at the next
// ball-out / halfway-line crossing.
export const regularTimeSec = process.env.DEBUG ? 30 : Math.round((config.matchMinutes ?? 5) * 60);
// --- Fouls, cards & injuries (2026-07-17 overhaul) ------------------------------------
// A slide only fouls if the slider is moving faster than a normal run at contact: at/below
// `slideFoulMinSpeed` (≈ max running speed) the slide is coasting (e.g. the slow tail of a
// dash) → NO foul, no injury. `maxSlideSpeed` is the top of the speed scale (≈ the dash
// launch speed = running speed × slideSpeedMultiplier); injury duration and foul "power"
// interpolate over [slideFoulMinSpeed, maxSlideSpeed].
export const slideFoulMinSpeed = 2.8;
// Top of the speed scale for injury duration + foul "power". NOT the dash LAUNCH speed
// (≈ slideFoulMinSpeed × slideSpeedMultiplier ≈ 9) — the dash decelerates before impact, so real
// contacts land ~5–7. Calibrated to a strong-CONTACT speed so a full-force dash reads as
// speedT ≈ 0.85–1 (lower = stricter). Tunable.
export const maxSlideSpeed = 7.0;
// Distance-to-ball is a MULTIPLIER on the foul's accumulation "power": a challenge right on
// the ball counts ×1; one made `flagrantFoulDist`+ away from the ball counts ×distMultMax.
// So a fast tackle far from the ball adds enough to jump straight past the red threshold in
// one go (a professional/off-the-ball foul → straight red), while the same speed on the ball
// is only ~a yellow.
// Slack (units) beyond touching distance (2 × playerRadius = 28) for a slide/opponent contact to
// register. A little margin, because the engine has already resolved the collision by the time we
// sample — the pair can read as just-separated on the detection tick and the hit would be missed.
export const slideContactMargin = 3;
// Slack (units) added to the player+ball touching radius when deciding whether the ball sat on the
// path a dash SWEPT through this tick (src/foulGeometry.ts). The engine resolves a collision and
// pushes the discs apart inside a single physics step, so a struck ball is already several units
// clear by the time onGameTick samples — the touch that should exempt the dash was never recorded.
// Small: it should excuse a ball the dasher actually went through, not merely one nearby.
export const sweptTouchMargin = 6;
// Slack (units) on the player+ball touching radius for the FOUL system's "he is on the ball right
// now" latch. Deliberately looser than handleBallTouch's +0.1: that test drives possession, offside
// and assists and must stay exact, while this one only decides whether a dash is exempt from being
// a foul.
export const foulBallTouchMargin = 6;
// How far the ball's velocity must depart from its free-flight prediction — (v + gravity) × damping,
// with damping read live off the disc — for the foul system to conclude a player STRUCK it. A dash
// at ~9 gives a stationary ball ~8.6 of velocity, so this only has to clear numeric noise and the
// small error from the curve gravity decaying between ticks (≤ ~0.1). Lower = more dashes exempted
// as ball-first; too low and an unrelated nudge elsewhere on the pitch starts excusing dashes.
export const foulBallStrikeDelta = 0.6;
// "Near full force, aimed right at him": a contact at/above this PRE-impact speed whose direction
// is within `hardFoulAlignment` (cosine) of the line to the opponent is ALWAYS a foul — even when
// the ball is closer than the man. Genuinely playing the ball first still exempts the whole slide
// (slidePlayedBall), so this only catches "I went through the player", not a real ball challenge.
export const hardFoulSpeed = 6.0;
export const hardFoulAlignment = 0.85; // ~32° cone
// Where dashHardness (src/foulGeometry.ts) STARTS ramping, for the far-foul booking floor. Not the
// speed at which a dash becomes a foul — that is slideFoulMinSpeed (2.8), and everything above it
// injures and accumulates as normal. This is only the point from which a far dash starts earning a
// GUARANTEED booking on top of what it accumulates anyway.
// 2026-09-12: 6.0 → 5.0. At 6.0 the floor was dead weight — plain accumulation already exceeded it
// at every distance and speed, so the ramp start only controlled whether an already-booked player got promoted to a second yellow.
// Starting at 5.0 puts that promotion across the band where contacts actually land (~5-7), which is
// the "more reds for strong dashes away from the ball" half of the retune.
export const hardFoulRampStart = 5.0;
// Ramps gently across the pitch (which is ~2300 wide): the multiplier only saturates once the
// ball is a good half-pitch away, so ONLY a full-force dash made from the other side of the pitch
// can reach the red threshold in one go. Anything nearer builds up instead.
// 2026-09-12: saturation moved 500 → 610 and the peak 5.0 → 5.5, to put STRAIGHT REDS where they
// were asked for — a committed dash roughly HALF THE BACK LINE from the ball (the back line spans
// ±mapBounds.y = 610, so half its length is 610 units). The two changes pull in opposite directions
// on purpose: the later saturation makes everything INSIDE 610 slightly gentler (at 300 the
// multiplier drops 3.40 → 3.21), which helps the yellow rate, while the higher peak makes the far
// end harsher. At 610 a speed-6.0 aligned dash now reaches 0.367 × 5.5 = 2.02 ≥ redThreshold, i.e.
// a straight red; before, that needed ~6.4 at 500+.
export const flagrantFoulDist = 610; // ball distance (units) at which distMult saturates
export const distMultMax = 5.5; // far + fast ⇒ base ≥ redThreshold ⇒ straight red
// Booking accumulation runs 0 → redThreshold (a "double yellow"), with the single yellow at
// the midpoint. A foul adds `lerp(foulPowerMin, foulPowerMax, speedT) × distMult` (foulPowerMax
// = yellowThreshold, so a close max-speed foul is worth ≈ one yellow). Crossing yellowThreshold
// books a yellow; crossing redThreshold books a red (2nd yellow). The meter is NOT reset by a
// yellow — it keeps climbing, and only decays with time.
export const yellowThreshold = 1.0;
export const redThreshold = 2.0;
export const foulPowerMin = 0.1; // a barely-fast on-ball foul adds very little
// A full-force dash straight at an opponent ON the ball (distMult ≈ 1) is worth well under a
// yellow on its own: it always INJURES, but it takes about two or three of them to book you
// (occasionally two, when the jitter runs high). Off-ball fouls escalate via distMult.
export const foulPowerMax = 0.45;
// The one deliberately random element: the per-foul accumulation increment is jittered so a
// close, max-speed foul crosses the yellow line ~70% of the time (30% lands just under).
export const accumJitterDown = 0.1;
export const accumJitterUp = 0.25;
// LAST-MAN foul floor: fouling as the last defender ALWAYS contributes at least a yellow
// (yellowThreshold), scaling up to lastManMaxMult the more isolated you are — measured by the
// distance from you to the SECOND-to-last team-mate, saturating at lastManMaxDist (~pitch width:
// you on one flank, the rest of the team on the other).
export const lastManMaxMult = 1.4;
export const lastManMaxDist = 2000;
// FAR HARD-DASH foul floor: a committed dash into an opponent from beyond the free-kick circle
// (freeKickBlockRadius), ramping from a yellow to a straight red (redThreshold) by hardFoulRedDist
// away from the ball. SCALED by dashHardness (src/foulGeometry.ts), so it fades in with speed
// instead of switching on at exactly hardFoulSpeed.
export const freeKickBlockRadius = 220; // free-kick force-field circle radius (also used in out.ts)
// 2026-09-12: 1100 → 610, i.e. half the back line (which spans ±mapBounds.y = 610). At 1100 the
// full red floor needed almost the length of the pitch and effectively never fired.
export const hardFoulRedDist = 610;
// FOUL-FROM-BEHIND floor: project the ball onto the victim→fouler axis. If the ball is BEHIND the
// victim (away from the fouler — the fouler clearly wasn't going for it), the foul contributes up to
// foulBehindMaxMult, ramping over foulBehindSatDiameters player diameters behind, then saturating.
// Combined with the other floors via max().
//
// 2026-09-12: this floor is now SCALED BY CONTACT SPEED (speedT, the same 0→1 ramp over
// [slideFoulMinSpeed, maxSlideSpeed] that drives injury duration). It used to guarantee a full
// yellow for ANY from-behind contact at any speed above the no-foul floor, with no speed term at
// all — the single biggest contributor to the yellow-card rate. A gentle nudge from behind now adds
// a fraction and a hard one still books instantly, which is the "moderately high" shape asked for.
// The LAST-MAN floor is deliberately left unscaled: denying a chance as the last defender is about
// the position, not the force.
export const foulBehindMaxMult = 1.3;
export const foulBehindSatDiameters = 1.5;
// The accumulation forgives over time: linear decay so a player sitting just under a yellow
// drains to 0 over a full match (regularTimeSec) of clean play. The SHOWN/pending card never
// decays (a booking stands).
export const foulAccumDecayPerSec = yellowThreshold / regularTimeSec;
// Injury duration bands (seconds), interpolated by contact speed over [slideFoulMinSpeed,
// maxSlideSpeed]. Mild 🩹 accompanies any non-red foul; severe ❌ only ever accompanies a
// straight red (far + fast), so severe injuries land toward the top of their band.
export const mildInjurySec = { min: 10, max: 22 };
export const severeInjurySec = { min: 33, max: 59 };
// Claiming a foul: hold the KICK button ~0.7s (foulClaimActivation ≈ +6 per ~116ms batch, i.e.
// ~51/s → 36 ≈ 0.7s), and you must START the hold within foulClaimStartWindowMs of being fouled.
// canCallFoulUntil (set in foul.ts) = now + start-window + hold, so finishing the hold by the
// deadline means you began within the 1.9s start window.
export const foulClaimActivation = 36;
export const foulClaimStartWindowMs = 1900;
export const foulClaimHoldMs = 700;
// Un-kickable grace on a placed free-kick ball (mirrors penaltyArmMs): a held kick button
// (e.g. left over from claiming the foul) can't insta-take the free kick.
export const freeKickArmMs = 600;
export const secondBallId = 24;
export const offsideDiscs = { red: [26, 27], blue: [28, 29] };
// Offside rule parameters. These are DEFAULTS; config.ts `offside` may override any
// subset. `enabled: false` disables the whole feature — the rule, the rewind/line
// display, the "SIN OFFSIDE" notice and the offside call. When enabled,
// offside is only enforced with at least `minPlayers` players on teams; below that a
// "SIN OFFSIDE con N jugadores o menos" notice is shown instead.
// `defenderRank` = which defender (counting from the goal) sets the offside line:
// 1 = last defender (offside only when 0 opponents are goal-side of the receiver;
// less strict for the attacker — R17 default), 2 = second-to-last (standard football).
export const offsideDefaults = {
  enabled: true,
  minPlayers: 7,
  defenderRank: 1,
};
