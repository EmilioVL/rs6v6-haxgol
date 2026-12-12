/* INJURIES IN THREE LEVELS. Every foul injures the player who takes it; how badly depends on what the
 * foul WEIGHS on the card meter (src/foul.ts handleSlide works the weight out: speed, distance to the ball, last
 * man, from behind, a little chance):
 *   🩹 curita       — under a yellow: the soft ones, the shortest;
 *   🩼 muleta       — a yellow or more: always counts as at least one yellow;
 *   🦽 silla de ruedas — from settings.injuryLevels.ambulance.from (in the fouler's own third; up to .fromFar far from
 *                     it, src/foulContext.ts): counts .weight (almost a red); a straight red is always this.
 * Each level has its own duration band and a random draw inside it (half the contact speed, half chance), and a
 * real injury name for flavour. The injured player is told which and how long is left when he tries to dash
 * (superpower.ts checkAllX, rate-limited).
 *
 * Pure but for Math.random (injectable), so it can be tested directly.
 */
import { injuryLevels, yellowThreshold } from "./settings";

export type InjuryLevel = "bandAid" | "cross" | "ambulance";

export const INJURY_EMOJI: Record<InjuryLevel, string> = { bandAid: "🩹", cross: "🩼", ambulance: "🦽" };

// Several real injuries per level, in Spanish (what a player reads).
export const INJURY_NAMES: Record<InjuryLevel, readonly string[]> = {
  bandAid: [
    "golpe en el tobillo",
    "pisotón",
    "patada en la canilla",
    "contusión en el muslo",
    "golpe en la rodilla",
    "raspón en la pierna",
    "calambre en el gemelo",
  ],
  cross: [
    "esguince de tobillo",
    "desgarro en el isquiotibial",
    "distensión en el gemelo",
    "contractura en el aductor",
    "esguince de rodilla",
    "desgarro en el cuádriceps",
    "golpe en las costillas",
  ],
  ambulance: [
    "rotura de ligamentos cruzados",
    "fractura de tibia y peroné",
    "rotura del tendón de Aquiles",
    "rotura de menisco",
    "fractura de tobillo",
    "luxación de hombro",
    // The PES joke (the injury report that ends «…fue más grave de lo que se creía, ha muerto!»), word for word; told
    // to the injured player himself it is «¡has muerto!» (toYou, below).
    "la lesión durante el partido fue más grave de lo que se creía, ¡ha muerto!",
  ],
};

// The level a foul of this weight (on the meter, before the level's own floor) causes. A straight red is always 🦽.
// `ambulanceAt`: the weight a 🦽 needs where the foul happened (src/foulContext.ts ambulanceFrom: higher far from the
// fouler's own goal); injuryLevels.ambulance.from when not given.
export const injuryLevelFor = (weight: number, straightRed = false, ambulanceAt: number = injuryLevels.ambulance.from): InjuryLevel =>
  straightRed || weight >= ambulanceAt ? "ambulance" : weight >= yellowThreshold ? "cross" : "bandAid";

// What the foul counts on the card meter once its level is known: 🩼 at least a yellow, 🦽 at least .weight.
export const injuryWeight = (weight: number, level: InjuryLevel): number =>
  level === "ambulance"
    ? Math.max(weight, injuryLevels.ambulance.weight)
    : level === "cross"
      ? Math.max(weight, yellowThreshold)
      : weight;

// Duration in ms: inside the level's band, half by the contact speed (speedT, 0→1) and half by chance.
export const injuryDurationMs = (level: InjuryLevel, speedT: number, rand: () => number = Math.random): number => {
  const band = injuryLevels[level].sec;
  const t = Math.min(1, Math.max(0, 0.5 * speedT + 0.5 * rand()));
  return Math.round((band.min + (band.max - band.min) * t) * 1000);
};

export const pickInjuryName = (level: InjuryLevel, rand: () => number = Math.random): string => {
  const names = INJURY_NAMES[level];
  return names[Math.min(names.length - 1, Math.floor(rand() * names.length))];
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// An injury name as the injured player reads it: the PES one turns to him («¡has muerto!»).
const toYou = (name: string) => name.replace("¡ha muerto!", "¡has muerto!");

// "🦽 Rotura de ligamentos cruzados: te faltan 23 segundos para recuperarte." With `who` (about someone else): "🦽 Juan — rotura de ligamentos cruzados: le faltan 23 segundos para recuperarse."
export const injuryLine = (level: InjuryLevel, name: string, msLeft: number, who?: string): string => {
  const sec = Math.ceil(msLeft / 1000);
  const left = sec === 1 ? "falta 1 segundo" : `faltan ${sec} segundos`;
  return who
    ? `${INJURY_EMOJI[level]} ${who} — ${name}: le ${left} para recuperarse.`
    : `${INJURY_EMOJI[level]} ${cap(toYou(name))}: te ${left} para recuperarte.`;
};

// The short form in the "te hicieron falta" line (told to the injured player): "🩹 golpe en el tobillo, 12 s".
export const injuryShort = (level: InjuryLevel, name: string, ms: number): string =>
  `${INJURY_EMOJI[level]} ${toYou(name)}, ${Math.ceil(ms / 1000)} s`;

// What a player hurt right now is told (a dash attempt), or null when he isn't injured. A slowdown without an
// injury avatar is the post-dash recovery, not an injury.
export type Hurt = { injuryAvatar: string; injuryLevel: InjuryLevel | null; injuryName: string; slowdown: number; slowdownUntil: number };
// `who`: the player's name when the asker is someone else.
export const currentInjury = (p: Hurt, now: number = Date.now(), who?: string): string | null =>
  p.injuryAvatar && p.injuryLevel && p.injuryName && p.slowdown && now < p.slowdownUntil
    ? injuryLine(p.injuryLevel, p.injuryName, p.slowdownUntil - now, who)
    : null;

// Is he injured right now? The level, or null (the post-dash recovery is a slowdown, not an injury).
export const injuredLevel = (p: Hurt, now: number = Date.now()): InjuryLevel | null =>
  p.injuryAvatar && p.injuryLevel && p.slowdown && now < p.slowdownUntil ? p.injuryLevel : null;

// An injured player's kick: the push his kick gave the ball (after - before) is cut to the level's
// `kick` share; what the ball already carried stays. Uninjured: the ball as it is.
export const injuredKick = (
  level: InjuryLevel | null,
  before: { x: number; y: number },
  after: { x: number; y: number },
): { x: number; y: number } => {
  if (!level) return after;
  const k = injuryLevels[level].kick;
  return { x: before.x + (after.x - before.x) * k, y: before.y + (after.y - before.y) * k };
};
