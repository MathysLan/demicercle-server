// Serveur arbitre du Jeu du Demi-Cercle. Node + ws, rien d'autre.
// Machine à états pilotée serveur (setTimeout côté serveur, seule autorité) :
//   lobby → setup → clue → guessing → results → (rotation du Guide) → … → end
//
// SÉCURITÉ CLÉ : la cible (`target`) n'est envoyée QU'au Guide (message ciblé).
// Les devineurs ne la reçoivent qu'en phase results. Un client ne peut donc pas
// tricher en la lisant, et il ne calcule aucun score : le serveur fait tout.
//
// Protocole texte (JSON) :
//   client  → { action:'join', name, code?, avatar? }
//   client  → { action:'start', rounds? }              host, depuis le lobby
//   client  → { action:'clue', text }                  Guide, phase clue
//   client  → { action:'guess', value }                devineur, phase guessing (0..100)
//   serveur → { type:'room', code, phase, you, players[] }
//   serveur → { type:'phase', phase, guide, guideName, theme, round, of, deadline, target? }
//                                                       (target présent UNIQUEMENT pour le Guide)
//   serveur → { type:'phase', phase:'guessing', …, clue }
//   serveur → { type:'phase', phase:'results', target, clue, theme, guesses[], scores[], deadline }
//   serveur → { type:'phase', phase:'end', podium[] }
//   serveur → { type:'guessed', count, of }            progression des votes
//   serveur → { type:'error', message }

const http = require('http');
const { WebSocketServer } = require('ws');
const engine = require('./engine-demicercle');
const THEMES = require('./themes');

const CONFIG = {
  SETUP_MS: +process.env.SETUP_MS || 3000,     // annonce du Guide + thème
  CLUE_MS: +process.env.CLUE_MS || 30000,      // le Guide réfléchit à son indice
  GUESS_MS: +process.env.GUESS_MS || 25000,    // les autres placent leur curseur
  RESULTS_MS: +process.env.RESULTS_MS || 9000, // révélation des scores
  ROUNDS: +process.env.ROUNDS || 0,            // 0 = un tour complet (= nb de joueurs)
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 10,
};

const rooms = new Map();
let nextId = 1;

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('demicercle-server OK\n');
});
const wss = new WebSocketServer({ server });

const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  let c;
  do { c = Array.from({ length: 4 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join(''); }
  while (rooms.has(c));
  return c;
}

function createRoom(code) {
  return {
    code,
    phase: 'lobby',
    players: new Map(),  // id -> { id, name, avatar, ws, score }
    hostId: null,
    order: [],           // ordre de rotation du Guide (ids figés au lancement)
    rounds: 0,           // total de rounds de la partie
    round: 0,            // round courant (1-based)
    usedThemes: [],
    r: null,             // état du round en cours (engine.createRound)
    timer: null,
  };
}

// ---------------------------------------------------------------- transport
wss.on('connection', (ws) => {
  ws.id = 'p' + nextId++;
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return sendError(ws, 'JSON invalide'); }
    if (m.action === 'join') onJoin(ws, m);
    else if (m.action === 'start') onStart(ws, m);
    else if (m.action === 'clue') onClue(ws, m.text);
    else if (m.action === 'guess') onGuess(ws, m.value);
    else sendError(ws, 'action inconnue');
  });
  ws.on('close', () => onLeave(ws));
});

// ---------------------------------------------------------------- lobby
function onJoin(ws, { name, code, avatar }) {
  if (ws.room) return sendError(ws, 'déjà dans une room');
  const cleanName = String(name || '').trim().slice(0, 16);
  if (!cleanName) return sendError(ws, 'il faut un pseudo');

  let room;
  if (code === undefined) {
    room = createRoom(newCode());
    rooms.set(room.code, room);
    room.hostId = ws.id;
  } else {
    room = rooms.get(String(code).trim().toUpperCase());
    if (!room) return sendError(ws, 'room introuvable');
    if (room.phase !== 'lobby') return sendError(ws, 'partie en cours');
    if (room.players.size >= CONFIG.MAX_PLAYERS) return sendError(ws, 'room pleine');
  }
  ws.room = room.code;
  room.players.set(ws.id, { id: ws.id, name: cleanName, avatar: String(avatar || '🙂').slice(0, 4), ws, score: 0 });
  sendRoomState(room);
}

function onStart(ws, msg) {
  const room = rooms.get(ws.room);
  if (!room) return sendError(ws, 'aucune room');
  if (ws.id !== room.hostId) return sendError(ws, 'seul le host peut lancer');
  if (room.phase !== 'lobby') return sendError(ws, 'partie déjà lancée');
  if (room.players.size < CONFIG.MIN_PLAYERS) return sendError(ws, `il faut au moins ${CONFIG.MIN_PLAYERS} joueurs`);

  for (const p of room.players.values()) p.score = 0;
  room.order = [...room.players.keys()];
  const asked = Math.trunc(+((msg && msg.rounds)) || 0);
  room.rounds = asked > 0 ? Math.min(20, asked) : room.order.length; // défaut : un tour complet
  room.round = 0;
  room.usedThemes = [];
  nextRound(room);
}

// ---------------------------------------------------------------- machine à états
function nextRound(room) {
  purge(room);
  if (room.round >= room.rounds) return endGame(room);
  room.round++;

  // Guide de ce round : rotation sur l'ordre figé, en sautant les partis.
  const guideId = pickGuide(room);
  if (!guideId) return endGame(room);

  const theme = engine.pickTheme(THEMES, room.usedThemes);
  room.usedThemes.push(theme.id);
  room.r = engine.createRound(guideId);
  room.r.theme = theme;
  room.r.target = engine.pickTarget();

  // Phase setup : on annonce le Guide + le thème à TOUS (sans la cible).
  room.r.phase = 'setup';
  broadcastPhase(room, 'setup', { deadline: Date.now() + CONFIG.SETUP_MS });
  setTimer(room, CONFIG.SETUP_MS, () => startClue(room));
}

function startClue(room) {
  room.r.phase = 'clue';
  // La cible part UNIQUEMENT vers le Guide (broadcastPhase l'ajoute pour lui seul).
  broadcastPhase(room, 'clue', { deadline: Date.now() + CONFIG.CLUE_MS });
  setTimer(room, CONFIG.CLUE_MS, () => {
    if (!room.r.clue) room.r.clue = '—'; // pas d'indice à temps : on avance quand même
    startGuessing(room);
  });
}

function onClue(ws, text) {
  const room = rooms.get(ws.room);
  if (!room || !room.r) return sendError(ws, 'aucun round en cours');
  const res = engine.validateClue(room.r, ws.id, text);
  if (!res.ok) return sendError(ws, res.error);
  room.r.clue = res.clue;
  startGuessing(room); // dès que le Guide a donné son indice
}

function startGuessing(room) {
  clearTimeout(room.timer);
  room.r.phase = 'guessing';
  broadcastPhase(room, 'guessing', { clue: room.r.clue, deadline: Date.now() + CONFIG.GUESS_MS });
  setTimer(room, CONFIG.GUESS_MS, () => showResults(room));
}

function onGuess(ws, value) {
  const room = rooms.get(ws.room);
  if (!room || !room.r) return sendError(ws, 'aucun round en cours');
  const res = engine.validateGuess(room.r, ws.id, value);
  if (!res.ok) return sendError(ws, res.error);
  room.r.guesses.set(ws.id, res.value); // remplace un vote précédent : on peut ajuster
  const expected = guessersCount(room);
  roomBroadcast(room, { type: 'guessed', count: room.r.guesses.size, of: expected });
  if (room.r.guesses.size >= expected) showResults(room); // tout le monde a voté
}

function showResults(room) {
  clearTimeout(room.timer);
  room.r.phase = 'results';
  const out = engine.computeResults(room.r);

  // Application des scores : chaque devineur gagne ses points, le Guide les siens.
  for (const gr of out.guessResults) {
    const p = room.players.get(gr.id);
    if (p) p.score += gr.points;
  }
  const guide = room.players.get(out.guideId);
  if (guide) guide.score += out.guidePoints;

  const guesses = out.guessResults.map((gr) => {
    const p = room.players.get(gr.id);
    return { id: gr.id, name: p ? p.name : '?', value: gr.value, points: gr.points };
  });

  broadcastPhase(room, 'results', {
    target: out.target,        // ← la cible n'est révélée à tous QU'ICI
    clue: room.r.clue,
    guidePoints: out.guidePoints,
    guesses,
    scores: scoreboard(room),
    deadline: Date.now() + CONFIG.RESULTS_MS,
  });
  setTimer(room, CONFIG.RESULTS_MS, () => nextRound(room));
}

function endGame(room) {
  purge(room);
  room.phase = 'lobby'; // la room reste vivante, le host peut relancer
  roomBroadcast(room, { type: 'phase', phase: 'end', podium: scoreboard(room) });
  sendRoomState(room);
}

// ---------------------------------------------------------------- départs
function onLeave(ws) {
  const room = rooms.get(ws.room);
  if (!room) return;
  room.players.delete(ws.id);
  if (room.r) room.r.guesses.delete(ws.id);

  if (room.players.size === 0) { clearTimeout(room.timer); rooms.delete(room.code); return; }
  if (ws.id === room.hostId) room.hostId = room.players.keys().next().value;

  // Le Guide part en plein round, ou plus assez de joueurs → retour au lobby.
  if (room.phase !== 'lobby' && (room.players.size < CONFIG.MIN_PLAYERS || (room.r && ws.id === room.r.guideId))) {
    clearTimeout(room.timer);
    purge(room);
    room.phase = 'lobby';
    roomBroadcast(room, { type: 'error', message: room.players.size < CONFIG.MIN_PLAYERS ? 'plus assez de joueurs - retour au lobby' : 'le Guide est parti - retour au lobby' });
    sendRoomState(room);
    return;
  }
  sendRoomState(room);
  if (room.r && room.r.phase === 'guessing' && room.r.guesses.size >= guessersCount(room)) showResults(room);
}

// ---------------------------------------------------------------- helpers
function pickGuide(room) {
  // rotation sur l'ordre de départ, en sautant ceux qui ont quitté
  const alive = room.order.filter((id) => room.players.has(id));
  if (!alive.length) return null;
  return alive[(room.round - 1) % alive.length];
}

const guessersCount = (room) => room.players.size - (room.players.has(room.r.guideId) ? 1 : 0);

function purge(room) {
  if (room.r) room.r.guesses.clear();
  room.r = null;
}

function scoreboard(room) {
  return [...room.players.values()]
    .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, score: p.score }))
    .sort((a, b) => b.score - a.score);
}

function setTimer(room, ms, fn) {
  clearTimeout(room.timer);
  room.timer = setTimeout(fn, ms);
}

// Diffuse un changement de phase. Payload commun à tous, SAUF la cible qui n'est
// ajoutée que pour le Guide (phases setup/clue). En results, target est publique.
function broadcastPhase(room, phase, extra) {
  room.phase = phase; // la room reflète la phase en cours (join refusé, départs gérés)
  const r = room.r;
  const base = {
    type: 'phase', phase,
    guide: r.guideId,
    guideName: (room.players.get(r.guideId) || {}).name || '?',
    theme: r.theme,        // { id, label, low, high } - le sujet + les pôles du cadran
    round: room.round, of: room.rounds,
    ...extra,
  };
  for (const p of room.players.values()) {
    const payload = base;
    if ((phase === 'setup' || phase === 'clue') && p.id === r.guideId) {
      sendJson(p.ws, { ...base, target: r.target }); // la cible, au Guide seulement
    } else {
      sendJson(p.ws, payload);
    }
  }
}

function sendRoomState(room) {
  const players = [...room.players.values()]
    .map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, score: p.score, host: p.id === room.hostId }));
  for (const p of room.players.values()) {
    sendJson(p.ws, { type: 'room', code: room.code, phase: room.phase, you: p.id, players });
  }
}

function roomBroadcast(room, obj) { for (const p of room.players.values()) sendJson(p.ws, obj); }
function sendJson(ws, obj) { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); }
const sendError = (ws, message) => sendJson(ws, { type: 'error', message });

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => console.log(`demicercle-server à l'écoute sur :${PORT}`));
