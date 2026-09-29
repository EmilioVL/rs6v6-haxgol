import { room, PlayerAugmented } from "../index";
import { chatColors } from "./settings";

// Haxball announcement styles.
export type ChatStyle =
  | "normal"
  | "bold"
  | "italic"
  | "small"
  | "small-bold"
  | "small-italic";
export const WHITE = 0xffffff;

export const sendMessage = (
  msg: string,
  p?: PlayerAugmented | PlayerObject | null,
  sender: string = "⚖️ Árbitro",
  color: number = chatColors.arbiter,
  style: ChatStyle = "small",
) => {
  const text = `[${sender}] ${msg}`;
  if (p) {
    room.sendAnnouncement(text, p.id, color, style, 2);
  } else {
    room.sendAnnouncement(text, undefined, color, style, 0);
  }
};

// High-importance line: BOLD + pure white, so it stands out (match result, key moments).
export const sendImportant = (
  msg: string,
  p?: PlayerAugmented | PlayerObject | null,
  sender: string = "⚖️ Árbitro",
) => sendMessage(msg, p, sender, WHITE, "bold");

// Private game-mechanic reminder — dash cooldown, powershot charge/lost, etc.
// Deliberately terse and muted so it reads as a small nudge, not commentary; sent with
// NO sender prefix (no "[…]" bracket at all). Usually targeted at a single player.
export const sendReminder = (
  msg: string,
  p?: PlayerAugmented | PlayerObject | null,
) => {
  if (p) {
    room.sendAnnouncement(msg, p.id, chatColors.reminder, "small", 2);
  } else {
    room.sendAnnouncement(msg, undefined, chatColors.reminder, "small", 0);
  }
};
