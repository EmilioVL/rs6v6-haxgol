// Configuración de la sala / Room configuration.
// El token de Haxball NO va acá: pegalo en token.txt (una línea) o usá la variable HAXBALL_TOKEN.
// The Haxball token does NOT go here: paste it into token.txt (one line) or set HAXBALL_TOKEN.

export default {
  // ── Sala / Room ──────────────────────────────────────────────────────
  // Nombre en la lista de salas. Cambiale lo que quieras, pero dejá el "(𝐇)" al final: es la marca de que
  // la sala juega con el reglamento de HaxGOL (la 𝐇 es la de 𝐇𝐚𝐱𝐆𝐎𝐋). / Name in the room list. Change it
  // freely, but keep the "(𝐇)" at the end: it marks the room as playing the HaxGOL ruleset.
  roomName: "RS 6v6 (𝐇)",
  public: false, // false = privada, sólo con link / private, link-only
  password: "", // "" = sin contraseña / no password
  maxPlayers: 16,
  geo: { code: "uy", lat: -34.9011, lon: -56.1645 }, // bandera y ubicación / flag and location (Montevideo)
  // Si nadie en la sala es admin, el próximo que entre pasa a ser admin (para mover equipos y
  // arrancar partidos). / If nobody in the room is admin, the next player to join becomes admin.
  autoAdmin: true,

  // ── Reglas / Rules ───────────────────────────────────────────────────
  // Duración del tiempo reglamentario, en minutos. Después viene el tiempo agregado y el partido
  // termina en la próxima pelota parada o cruce de mitad de cancha.
  // Regular time in minutes. Then added time, and the match ends at the next stoppage or when the
  // ball crosses the halfway line.
  matchMinutes: 5,
  offside: {
    enabled: false, // la sala de HaxGOL juega SIN offside / HaxGOL's room plays WITHOUT offside
    // minPlayers: 7,   // con menos jugadores en cancha no se cobra / not enforced below this many players on the pitch
    // defenderRank: 1, // 1 = último defensor, 2 = penúltimo (fútbol real) / 1 = last defender, 2 = second-to-last
  } as { enabled?: boolean; minPlayers?: number; defenderRank?: number },
};
