<h1 align="center">RS 6v6 — Reglamento HaxGOL</h1>

<p align="center">
  Script de sala de Haxball con las reglas del <b>Real Soccer 6v6 uruguayo</b>, tal como se juegan en HaxGOL.<br/>
  <i>Haxball room script with the rules of <b>Uruguayan Real Soccer 6v6</b>, exactly as played in HaxGOL.</i>
</p>

<p align="center">
  <a href="#español">Español</a> · <a href="#english">English</a>
</p>

---

## Español

### Qué es

Este es el **motor de reglas** de la sala HaxGOL: el mapa, la física y todas las reglas que hacen que el
RS 6v6 que se juega en Uruguay sea distinto del Haxball común (faltas, tarjetas, laterales, córners,
penales, dash, powershot, tiempo agregado…). Con esto podés abrir tu propia sala y jugar **con las mismas
reglas** que en la sala pública y en la liga: para entrenar, para amistosos o para organizar partidos.

Es un fork de [JJRS](https://github.com/jakjus/jjrs) de Jakub Juszko, con las reglas que fueron
evolucionando en la sala de HaxGOL.

### Instalación

Necesitás [Node.js](https://nodejs.org) 18 o más nuevo.

```sh
git clone https://github.com/EmilioVL/rs6v6-haxgol.git
cd rs6v6-haxgol
npm install
```

1. Sacá un token en https://www.haxball.com/headlesstoken.
2. Pegalo en un archivo `token.txt` en la carpeta del proyecto (una sola línea). También podés usar la variable de entorno `HAXBALL_TOKEN`.
3. Arrancá la sala:

```sh
npm start
```

En la consola aparecen el **link de la sala** y la **contraseña de admin** (`!admin <contraseña>`). Con
`autoAdmin` activado (por defecto), el primero que entra a una sala sin admins pasa a ser admin: mové a
los jugadores a los equipos y arrancá el partido desde el menú de Haxball.

### Configuración

- **`config.ts`**: nombre de la sala, pública/privada, contraseña, máximo de jugadores, duración del
  partido (`matchMinutes`) y offside. El nombre trae **`(𝐇)`** al final: cambiale lo demás, pero dejalo,
  así en la lista de salas se sabe que se juega con el reglamento de HaxGOL.
- **`src/settings.ts`**: todos los números de las reglas (umbrales de tarjetas, duración de lesiones,
  potencia del dash y del powershot, tiempos de los tiros libres y penales…), comentados. Si cambiás
  algo, ya no es el reglamento oficial, pero sirve para probar.

### Las reglas

**Dash (barrida).** Mantené **X** (patear) apretado un momento y salís disparado en la dirección en la
que te movés. Sólo sale si te estás moviendo: quieto, la carga espera hasta que arranques (con X todavía
apretado). Después de un dash quedás un par de segundos más lento, y el próximo recién lo tenés a los 17
segundos (⏳ te avisa cuánto falta). Si pateás la pelota en pleno dash, la velocidad extra pasa al tiro:
sale más fuerte y con más efecto; si la mandás para el lado contrario al que ibas, sale más floja. Una
pelota que te viene de frente no le quita velocidad a la patada de un dash. En la primera patada de un
córner, saque de arco o tiro libre, el dash suma velocidad salga para donde salga.

**Faltas.** Un dash que choca a un rival yendo hacia él, más rápido que corriendo, y **sin haber tocado
antes la pelota**, es falta. Si jugaste la pelota primero, el resto del dash está limpio. Si estabas más
cerca de la pelota que del rival, sólo es falta si lo chocás fuerte y de frente. Un choque entre dos que
se barren a la vez no es falta de nadie.
- El que recibe la falta queda **lesionado**, más lento, en tres niveles según lo que pesó la falta:
  🩹 (8 a 20 segundos), 🩼 (20 a 38; cuenta por lo menos como amarilla) y 🦽 (33 a 58; casi una roja, y
  siempre en una roja directa). Lejos del arco del que hizo la falta, el 🦽 cuesta más. Al recibirla te
  dice qué lesión es y cuánto dura, y si intentás un dash lesionado te lo recuerda.
- **Lesionado** no podés hacer dash, tus patadas salen más flojas (más cuanto peor la lesión) y no cargás
  el powershot.
- **Ley de ventaja:** el partido sigue. El que recibió la falta puede **reclamarla** manteniendo **X**
  durante los próximos segundos: se cobra tiro libre, o **penal** si fue dentro del área. Si no la
  reclama, se sigue jugando. Una falta bien reclamada anula un lateral, córner o saque de arco pendiente.
  Una falta pasada la línea de fondo al lado del arco, dentro del ancho del área, también es penal.

**Tarjetas.** Cada falta suma a un medidor que baja solo con el tiempo (en un partido entero de juego
limpio vuelve a cero). Al llegar a 0,95 es **amarilla 🟨**, a 2 es **roja 🟥** (segunda amarilla). Lo que
suma cada falta depende de:
- la **velocidad** del choque y la **distancia a la pelota** (una barrida fuerte lejos de la pelota puede
  ser roja directa);
- **último hombre**: si sos el último defensor, la falta es por lo menos amarilla;
- **cortar un contragolpe**: si el rival recién recuperó la pelota y sale de contra, la falta es por lo
  menos amarilla;
- **en tu propia área yendo a la pelota**: suma menos, y como último hombre no pasa de amarilla (ya se
  cobra el penal);
- **de atrás**: si la pelota estaba detrás del rival, la falta suma más cuanto más fuerte;
- un poco de azar, así que no todas las faltas iguales terminan igual.

Las tarjetas se muestran en la **próxima pelota parada** (lateral, córner, tiro libre, gol o final). El
expulsado sale de la cancha. Si un equipo se queda sin jugadores por expulsiones, pierde por abandono.
Salir y volver a entrar no borra una tarjeta dentro del mismo partido.

**Pelota afuera.** Lateral, saque de arco y córner se ejecutan **sólo por el equipo que corresponde**: si
la patea el otro, vuelve a su lugar. En el lateral los rivales quedan detrás de una línea; en el saque de
arco, fuera del área; en el córner, fuera de un círculo. Cerca de una esquina, la diagonal que pasa por la
esquina de la cancha decide si salió por el fondo (córner o saque de arco) o por el costado (lateral); un
lateral que sale ahí se saca desde la línea, a la distancia de un córner. Si no se saca a tiempo (la pelota empieza a
titilar a los 6 segundos), el lateral pasa al otro equipo y el saque de arco se vuelve córner. Si tenías X
apretado cuando la pelota se acomodó, con esa patada no sale: soltá y volvé a apretar (vale para toda
pelota parada, también tiros libres y penales); un dash que venía en marcha se frena ahí.

**Tiros libres.** Los rivales quedan fuera de un círculo alrededor de la pelota y se acomodan del lado de
su arco, y nunca más lejos de su arco que donde estaban (salvo un tiro libre sobre la línea de su propio
arco, donde no hay lugar fuera del círculo). La pelota no se puede patear durante un instante, para que un X mantenido no la saque sin
querer. La primera patada de un córner, saque de arco, tiro libre o penal sale más rápida y con más efecto
(la del lateral no). Un gol directo de córner o tiro libre (lo mete el que lo pateó) no tiene asistencia.

**Penales.** Patea el compañero más cerca del punto penal; ataja el rival más cerca de su arco. El resto
queda fuera del área. El tiro sale derecho y a velocidad fija: apuntás con el ángulo con el que llegás a
la pelota. Antes de que se patee, el que patea y el arquero no se pueden hacer falta. Si el que patea o el
arquero se va, lo reemplaza el compañero más cercano.

**Powershot (bomba).** Mantené la pelota pegada 2 segundos y se carga (🔋). La próxima patada sale mucho
más fuerte, pero frena antes que un tiro normal. Si te alejás de la pelota se pierde la carga (🪫), y si
la patea otro no le sirve.

**Efecto.** Cada patada toma efecto según cómo te estás moviendo: la pelota se curva hacia el lado
contrario de tu movimiento, y se va perdiendo igual en todas las patadas.

**Tiempo.** Tiempo reglamentario de `matchMinutes` (5 por defecto). Después se anuncia el **tiempo
agregado** (2/5 del tiempo que la pelota estuvo parada). Cumplido el agregado, el partido termina en la
**próxima pelota parada o cuando la pelota cruza la mitad de cancha**. **Última jugada:** si en ese
momento hay una pelota parada pendiente para un equipo que va perdiendo o empatando, se la deja ejecutar
y el partido termina en la siguiente parada. **Un penal siempre se patea:** cobrado antes o después de
cumplido el tiempo, vaya ganando quien vaya, es la última jugada y se juega hasta la parada siguiente.
**Falta en el área en la última jugada:** cumplido el tiempo, no hace falta reclamarla. La jugada sigue
(ley de ventaja), y en la parada que terminaría el partido, si todavía se podía reclamar, el árbitro cobra
el penal en vez del final. Una sola vez. Un empate queda empate.

**Offside.** Desactivado por defecto (la sala de HaxGOL juega sin offside). Se activa en `config.ts`.

**Pausa.** Si un admin pausa, el script no despausa solo, aunque esté armando una pelota parada.

### Comandos

- `!help`: los comandos.
- `!admin <contraseña>`: pasar a admin (la contraseña sale en la consola).
- `!rs`: recargar el mapa (admins).
- `!script`, `!version`: de dónde sale el script.

### Diferencias con JJRS

Respecto a [JJRS 1.3.7](https://github.com/jakjus/jjrs):
- **Sin sprint** y **sin teamplay boost**: sólo dash. El ícono 👟 aparece cuando el dash sale, no mientras cargás.
- **Faltas y tarjetas nuevas**: medidor acumulativo que baja con el tiempo, lesiones, última línea,
  faltas de atrás, roja directa por barridas lejos de la pelota, "jugó la pelota primero", choques
  mutuos, tarjetas mostradas en la próxima pelota parada, abandono por expulsiones.
- **Reclamo de falta con ventaja**, que puede anular un lateral/córner/saque de arco pendiente.
- **Pelotas paradas exclusivas** del equipo que saca, con cuenta regresiva y cambio de posesión.
- **Tiros libres** con ubicación segura de los defensores; **penales** con pelota fija, tiro recto y
  reemplazo del pateador o arquero.
- **Powershot**, **dash shot** y efecto nuevo.
- **Reloj propio**: tiempo agregado, final en pelota parada y última jugada.
- **Física del mapa**: jugadores con un poco menos de aceleración, pelota que rueda un poco más, y la
  barrera del lateral separada arriba/abajo.
- Se sacaron el draft, el ELO y la base de datos: esto es sólo el reglamento.

### Créditos y licencia

Podés usarlo, modificarlo y hostearlo libremente, incluso sin publicar tus cambios. **La única condición:**
toda sala que use este código (o uno basado en él) tiene que mostrarle a sus jugadores el crédito
**"Reglamento RS 6v6 de HaxGOL — github.com/EmilioVL/rs6v6-haxgol"**, al entrar o con un comando que se
anuncie al entrar. La sala ya lo hace así como viene. Detalles en `LICENSE`.

**El nombre de tu sala:**
- ✅ La única marca de estas reglas es **`(𝐇)` al final del nombre**, como viene en `config.ts`:
  `Pibes RS 6v6 (𝐇)`. Es opcional (el crédito en el chat es lo obligatorio).
- ❌ **"HaxGOL" no puede ir en el nombre de tu sala, de ninguna forma**: ni en letra común ni en letra especial
  (**𝐇𝐚𝐱𝐆𝐎𝐋**), escrito como sea (`HaxGOL`, `haxgol`, `Hax Gol`…). Tampoco podés presentar tu sala como una sala
  de HaxGOL. Las salas oficiales son sólo las que se enlazan desde https://haxgol.duckdns.org/play.
- En el chat sí: el crédito "Reglamento RS 6v6 de HaxGOL" va ahí, y es obligatorio.
- Una versión modificada tampoco puede presentarse como el reglamento oficial de HaxGOL.

Basado en [JJRS](https://github.com/jakjus/jjrs) de [Jakub Juszko](https://github.com/jakjus) (MIT); su
aviso de copyright se mantiene en `LICENSE`.

Jugá en la sala pública de HaxGOL: https://haxgol.duckdns.org/play

---

## English

### What it is

This is the **rules engine** of the HaxGOL room: the map, the physics and every rule that makes Uruguayan
RS 6v6 different from plain Haxball (fouls, cards, throw-ins, corners, penalties, dash, powershot, added
time…). With it you can host your own room and play **by the same rules** as the public room and the
league: for practice, friendlies or organised matches.

It's a fork of [JJRS](https://github.com/jakjus/jjrs) by Jakub Juszko, carrying the rules that evolved in
the HaxGOL room.

### Install

You need [Node.js](https://nodejs.org) 18 or newer.

```sh
git clone https://github.com/EmilioVL/rs6v6-haxgol.git
cd rs6v6-haxgol
npm install
```

1. Get a token at https://www.haxball.com/headlesstoken.
2. Paste it into a `token.txt` file in the project folder (a single line), or set the `HAXBALL_TOKEN` environment variable.
3. Start the room:

```sh
npm start
```

The console prints the **room link** and the **admin password** (`!admin <password>`). With `autoAdmin` on
(the default), the first player to join a room with no admin becomes admin: move players to teams and
start the match from Haxball's menu.

### Configuration

- **`config.ts`**: room name, public/private, password, max players, match length (`matchMinutes`) and offside.
  The name ends in **`(𝐇)`**: change the rest, but keep it, so the room list shows the room plays the HaxGOL ruleset.
- **`src/settings.ts`**: every number behind the rules (card thresholds, injury lengths, dash and powershot
  strength, free-kick and penalty timings…), commented. Changing them means it's no longer the official
  ruleset, but it's handy for experiments.

### The rules

**Dash (slide).** Hold **X** (kick) for a moment and you burst in the direction you're moving. After a
dash you're slower for a couple of seconds, and the next one is available after 17 seconds (⏳ tells you
how long). It only fires while you're moving: standing still, the charge waits until you move (X still
held). Kicking the ball mid-dash transfers the extra speed into the shot: harder and with more curve; sent
back against your run, it comes out weaker. A ball coming at you doesn't take pace off a dash kick. On the
first kick of a corner, goal kick or free kick, the dash adds pace whatever the angle.

**Fouls.** A dash that hits an opponent while closing on him, faster than a run, and **without playing
the ball first**, is a foul. Played the ball first? The rest of the dash is clean. Nearer the ball than
the man? Only a hard, head-on hit is a foul. Two players dashing into each other is nobody's foul.
- The fouled player is **injured** (slowed), in three levels by what the foul weighed: 🩹 (8–20 s), 🩼
  (20–38 s; counts as at least a yellow) and 🦽 (33–58 s; almost a red, and always on a straight red). Far
  from the fouler's own goal a 🦽 takes more. You're told the injury and how long it lasts, and reminded
  if you try to dash while injured.
- **Injured** you can't dash, your kicks are weaker (the worse the injury, the weaker) and you can't charge
  the powershot.
- **Advantage:** play goes on. The fouled player can **claim** it by holding **X** in the next few
  seconds: a free kick, or a **penalty** inside the box. Unclaimed, play continues. A claimed foul
  overrides a pending throw-in, corner or goal kick. A foul past the goal line beside the goal, within
  the box's width, is a penalty too.

**Cards.** Each foul adds to a meter that drains by itself over time (a full match of clean play empties
it). At 0.95 it's a **yellow 🟨**, at 2 a **red 🟥** (second yellow). What each foul adds depends on:
- the **impact speed** and the **distance to the ball** (a hard slide far from the ball can be a straight red);
- **last man**: fouling as the last defender is at least a yellow;
- **stopping a counter**: fouling a player whose team just won the ball and is breaking is at least a yellow;
- **in your own box going for the ball**: it weighs less, and as last man it stops at a yellow (the
  penalty is the punishment);
- **from behind**: if the ball was behind the victim, the foul weighs more the harder it is;
- a little randomness, so identical fouls don't always end the same.

Cards are shown at the **next stoppage** (throw-in, corner, free kick, goal or full time). A sent-off
player leaves the pitch. A team left with nobody by red cards loses by forfeit. Leaving and rejoining
doesn't wipe a card within the same match.

**Ball out.** Throw-ins, goal kicks and corners can **only be taken by the awarded team**: if the other
side kicks it, it goes back to its spot. Opponents are kept behind a line (throw-in), out of the box (goal
kick) or out of a circle (corner). Near a corner, the diagonal through the pitch's corner decides whether
it went out over the end line (corner or goal kick) or the sideline (throw-in); a throw-in given there is
taken from the sideline, a corner's distance in. Not taken in time (the ball starts flashing at 6 s)? The throw-in goes
to the other team and the goal kick becomes a corner. If you were already holding X when the ball was
placed, that kick doesn't take it: let go and press again (any set piece, free kicks and penalties too); a
dash still running at that moment stops dead.

**Free kicks.** Opponents are kept outside a circle around the ball and placed goal-side, and never further from their goal than they stood (except a free kick on their own goal
line, where there's no room outside the circle). The ball can't
be kicked for a moment, so a held X can't take it by accident. The first kick of a corner, goal kick, free
kick or penalty is quicker and curls more (not a throw-in's). A goal straight from a corner or free kick (scored by
the taker) has no assist.

**Penalties.** The team-mate nearest the spot takes it; the opponent nearest his goal keeps. Everyone else
stays out of the box. The shot is straight at a fixed speed: you aim with your approach angle. Before the
kick, the taker and the keeper can't foul each other. If the taker or keeper leaves, the nearest team-mate
takes over.

**Powershot.** Keep the ball glued to you for 2 seconds and it charges (🔋). Your next kick is much
harder, but it slows down sooner than a normal shot. Drift away from the ball and the charge is lost (🪫);
anyone else kicking it gets no boost.

**Curve.** Every kick takes spin from how you're moving: the ball curls away from your direction of travel, and the curve fades the same way on every kick.

**Time.** Regular time of `matchMinutes` (5 by default). Then **added time** is announced (2/5 of the time
the ball was dead). Once it's up, the match ends at the **next stoppage or when the ball crosses the
halfway line**. **Last play:** if a set piece is pending at that moment for a team that is losing or
level, it's played and the match ends at the following stoppage. **A penalty is always taken:** called
before or after time is up, whoever is winning, it's the last play and runs to the following stoppage.
**A box foul on the last play:** after time up it needs no claim. Play goes on (advantage), and at the
stoppage that would end the match, if it could still be claimed, the referee gives the penalty instead of
full time. Only once. A draw stays a draw.

**Offside.** Off by default (HaxGOL plays without offside). Enable it in `config.ts`.

**Pause.** When an admin pauses, the script never unpauses by itself, even while setting up a set piece.

### Commands

- `!help`: list the commands.
- `!admin <password>`: become admin (the password is printed in the console).
- `!rs`: reload the map (admins).
- `!script`, `!version`: where the script comes from.

### Differences from JJRS

Compared to [JJRS 1.3.7](https://github.com/jakjus/jjrs):
- **No sprint** and **no teamplay boost**: dash only. The 👟 icon shows when the dash fires, not while charging.
- **New fouls and cards**: a cumulative meter that decays, injuries, last-man, from-behind and far-from-ball
  straight reds, "played the ball first", mutual charges, cards shown at the next stoppage, forfeit by red cards.
- **Foul claim with advantage**, which can override a pending throw-in/corner/goal kick.
- **Set pieces exclusive** to the awarded team, with a countdown and change of possession.
- **Free kicks** with safe defender placement; **penalties** with a fixed ball, a straight shot and
  taker/keeper replacement.
- **Powershot**, **dash shot** and reworked curve.
- **Own match clock**: added time, ending at a stoppage, and the last play.
- **Map physics**: slightly lower player acceleration, a ball that rolls a little further, and a split
  top/bottom throw-in barrier.
- Draft, ELO and the database were removed: this is only the ruleset.

### Credits and licence

You may use, modify and host it freely, even without publishing your changes. **The one condition:** any
room running this code (or code based on it) must show its players the credit **"Reglamento RS 6v6 de
HaxGOL — github.com/EmilioVL/rs6v6-haxgol"**, on joining or through a command announced on joining. The room
already does this out of the box. Details in `LICENSE`.

**Your room's name:**
- ✅ The only mark of this ruleset is **`(𝐇)` at the end of the name**, as `config.ts` ships it:
  `Pibes RS 6v6 (𝐇)`. It's optional (the credit in chat is what's required).
- ❌ **"HaxGOL" can't be in your room's name in any form**: neither in plain nor in stylized letters
  (**𝐇𝐚𝐱𝐆𝐎𝐋**), however it's written (`HaxGOL`, `haxgol`, `Hax Gol`…). Nor can you present your room as a
  HaxGOL room. The official rooms are only the ones linked from https://haxgol.duckdns.org/play.
- In chat, yes: the credit "Reglamento RS 6v6 de HaxGOL" goes there, and it's required.
- A modified version can't present itself as the official HaxGOL ruleset either.

Based on [JJRS](https://github.com/jakjus/jjrs) by [Jakub Juszko](https://github.com/jakjus) (MIT); his
copyright notice is kept in `LICENSE`.

Play in the public HaxGOL room: https://haxgol.duckdns.org/play
