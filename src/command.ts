import { sendMessage } from "./message";
import { room, PlayerAugmented, version, adminPass, loadStadium } from "../index";
import config from "../config";

export const isCommand = (msg: string) => msg.trim().startsWith("!");
export const handleCommand = (p: PlayerAugmented, msg: string) => {
  let commandText = msg.trim().slice(1);
  let commandName = commandText.split(" ")[0];
  let commandArgs = commandText.split(" ").slice(1);
  if (commands[commandName]) {
    commands[commandName](p, commandArgs);
  } else {
    sendMessage("Comando no encontrado.", p);
  }
};

type commandFunc = (p: PlayerAugmented, args: Array<string>) => void;
const commands: { [key: string]: commandFunc } = {
  help: (p) => showHelp(p),
  admin: (p, args) => adminLogin(p, args),
  rs: (p) => rs(p),
  script: (p) => script(p),
  version: (p) => showVersion(p),
};

// !admin <password> — the password is printed in the console when the room starts.
const adminLogin = (p: PlayerAugmented, args: string[]) => {
  if (args.length < 1) {
    sendMessage("Uso: !admin <contraseña>", p);
    return;
  }
  if (args[0] === adminPass) {
    room.setPlayerAdmin(p.id, true);
    sendMessage("Ahora sos admin.", p);
  } else {
    sendMessage("Contraseña incorrecta.", p);
  }
};

// !rs — reload the Real Soccer stadium (admins only).
const rs = (p: PlayerAugmented) => {
  if (!room.getPlayer(p.id).admin) {
    sendMessage("❌ Sólo para admins. Si sos admin, entrá con !admin <contraseña>.", p);
    return;
  }
  room.stopGame();
  loadStadium();
  sendMessage(`${p.name} recargó el mapa RS 6v6.`);
};

const showHelp = (p: PlayerAugmented) => {
  sendMessage(
    `${config.roomName}. Comandos: ${Object.keys(commands)
      .map((k) => "!" + k)
      .join(", ")}. Mantené X para cargar el dash; si te hacen falta, mantené X para reclamarla.`,
    p,
  );
};

const script = (p: PlayerAugmented) => {
  sendMessage(
    "Reglamento RS 6v6 de HaxGOL — github.com/EmilioVL/rs6v6-haxgol · basado en github.com/jakjus/jjrs",
    p,
  );
};

const showVersion = (p: PlayerAugmented) => {
  sendMessage(`rs6v6-haxgol v${version} — github.com/EmilioVL/rs6v6-haxgol`, p);
};
