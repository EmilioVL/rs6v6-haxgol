import { PlayerAugmented, room, toAug } from "../index";

export const applySlowdown = () => {
  room
    .getPlayerList()
    .filter((p) => p.team != 0)
    .forEach((p) => {
      const pAug = toAug(p);
      if (new Date().getTime() > pAug.slowdownUntil) {
        if (pAug.slowdown) {
          pAug.slowdown = 0;
          pAug.injuryAvatar = ""; // injury over — no base avatar to revert to anymore
          // Clear the injury 🩹/🩼/🦽 avatar only if it's still the current one — a card or dash
          // set afterwards owns the avatar now and must not be wiped. (The post-dash recovery
          // slowdown has no injury avatar, so this correctly leaves the avatar untouched.)
          if (pAug.avatarToken === pAug.injuryAvatarToken) {
            room.setPlayerAvatar(p.id, null);
          }
          room.setPlayerDiscProperties(p.id, { xgravity: 0, ygravity: 0 });
        }
        return;
      }
      const props = room.getPlayerDiscProperties(p.id);
      if (!props) {
        return;
      }
      // Always rewritten, even with a speed component at exactly 0: that is every tick for a player pressed against
      // a bCoef-0 straight line (the throw-in barrier), and skipping then left his gravity frozen from before he
      // touched it — a brake turned into a push the moment he went the other way along the line.
      room.setPlayerDiscProperties(p.id, {
        xgravity: -props.xspeed * pAug.slowdown,
        ygravity: -props.yspeed * pAug.slowdown,
      });
    });
};
