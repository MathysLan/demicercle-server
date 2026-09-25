// Serveur arbitre du Jeu du Demi-Cercle. Node + ws, rien d'autre.
// Machine à états pilotée serveur, SANS timer de gameplay : c'est le MJ (host)
// qui fait avancer les phases, et les devineurs signalent « prêt » en validant.
//   lobby → setup → clue → guessing → results → (rotation du Guide) → … → end
//
// SÉCURITÉ : la cible (`target`) n'est envoyée qu'au Guide (setup/clue). Les
// devineurs ne la reçoivent qu'en `results`. Pendant `guessing`, les positions
// LIVE des devineurs (`move`) sont diffusées UNIQUEMENT au Guide — jamais entre
// devineurs, pour qu'ils ne se copient pas.
//
// Protocole texte (JSON) :
//   client  → { action:'join', name, code?, avatar? }
//             avatar = { kind:'emoji', emoji } | { kind:'image', emoji, src } — revalidé par src/avatar.js
//   client  → { action:'start', rounds? }              host, lobby
//   client  → { action:'next' }                        host : phase suivante
//   client  → { action:'clue', text }                  Guide, phase clue
//   client  → { action:'move', value }                 devineur, phase guessing (curseur live)
//   client  → { action:'guess', value }                devineur : valide (= prêt)
//   serveur → { type:'room', code, phase, you, players[] }
//   serveur → { type:'phase', phase, guide, guideName, theme, round, of, isHost, target? }
//   serveur → { type:'phase', phase:'guessing', …, clue }
//   serveur → { type:'move', id, value }               (au Guide seul) curseur live d'un devineur
//   serveur → { type:'ready', ids[], of }              qui a validé son vote
//   serveur → { type:'phase', phase:'results', target, clue, guidePoints, guesses[], scores[] }
//   serveur → { type:'phase', phase:'end', podium[] }
//   serveur → { type:'error', message }

const http = require('http');
const { WebSocketServer } = require('ws');
const engine = require('./engine-demicercle');
const THEMES = require('./themes');
const { cleanAvatar } = require('./avatar');
const presenceJoueurs = require('./presence');

const CONFIG = { ROUNDS: +process.env.ROUNDS || 0, MIN_PLAYERS: 2, MAX_PLAYERS: 10 };

const rooms = new Map();
let nextId = 1;

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('demicercle-server OK\n');
});
const wss = new WebSocketServer({ server });
// Présence applicative : un onglet gelé ne reste pas compté dans sa room (voir
// presence.js). Le module ne fait que fermer le socket ; le départ habituel fait le reste.
const presence = presenceJoueurs.attach(wss);

const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() { let c; do { c = Array.from({ length: 4 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join(''); } while (rooms.has(c)); return c; }

function createRoom(code) {
  return {
    code, phase: 'lobby',
    players: new Map(), hostId: null,
    mode: 'auto',   // 'auto' = thèmes du catalogue ; 'custom' = le Guide écrit le sien
    order: [], rounds: 0, round: 0, usedThemes: [],
    r: null, // état du round : engine.createRound + locked Set
  };
}

// ---------------------------------------------------------------- transport
wss.on('connection', (ws) => {
  ws.id = 'p' + nextId++;
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return sendError(ws, 'JSON invalide'); }
    if (presence.consume(ws, m)) return;   // { action: 'presence' } : jamais « action inconnue »
    if (m.action === 'join') onJoin(ws, m);
    else if (m.action === 'start') onStart(ws, m);
    else if (m.action === 'next') onNext(ws);
    else if (m.action === 'theme') onTheme(ws, m);
    else if (m.action === 'clue') onClue(ws, m.text);
    else if (m.action === 'move') onMove(ws, m.value);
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
  if (code === undefined) { room = createRoom(newCode()); rooms.set(room.code, room); room.hostId = ws.id; }
  else {
    room = rooms.get(String(code).trim().toUpperCase());
    if (!room) return sendError(ws, 'room introuvable');
    if (room.phase !== 'lobby') return sendError(ws, 'partie en cours');
    if (room.players.size >= CONFIG.MAX_PLAYERS) return sendError(ws, 'room pleine');
  }
  ws.room = room.code;
  room.players.set(ws.id, { id: ws.id, name: cleanName, avatar: cleanAvatar(avatar, '🙂'), ws, score: 0 });
  sendRoomState(room);
}

function onStart(ws, msg) {
  const room = rooms.get(ws.room);
  if (!room) return sendError(ws, 'aucune room');
  if (ws.id !== room.hostId) return sendError(ws, 'seul le MJ peut lancer');
  if (room.phase !== 'lobby') return sendError(ws, 'partie déjà lancée');
  if (room.players.size < CONFIG.MIN_PLAYERS) return sendError(ws, `il faut au moins ${CONFIG.MIN_PLAYERS} joueurs`);
  for (const p of room.players.values()) p.score = 0;
  room.order = [...room.players.keys()];
  const asked = Math.trunc(+((msg && msg.rounds)) || 0);
  room.rounds = asked > 0 ? Math.min(20, asked) : room.order.length;
  room.mode = (msg && msg.mode === 'custom') ? 'custom' : 'auto';
  room.round = 0; room.usedThemes = [];
  nextRound(room);
}

// Mode custom : le Guide définit son thème (label + extrémités). Pas la cible.
function onTheme(ws, m) {
  const room = rooms.get(ws.room);
  if (!room || !room.r) return sendError(ws, 'aucun round en cours');
  if (room.phase !== 'setup') return sendError(ws, "ce n'est pas le moment");
  if (ws.id !== room.r.guideId) return sendError(ws, 'seul le Guide définit le thème');
  const label = String(m.label || '').trim().slice(0, 40);
  const low = String(m.low || '').trim().slice(0, 24);
  const high = String(m.high || '').trim().slice(0, 24);
  if (!label || !low || !high) return sendError(ws, 'remplis le thème et les deux extrémités');
  room.r.theme = { id: 'custom', label, low, high };
  startClue(room); // le Guide enchaîne sur l'indice
}

// Le MJ fait avancer la phase courante.
function onNext(ws) {
  const room = rooms.get(ws.room);
  if (!room) return sendError(ws, 'aucune room');
  if (ws.id !== room.hostId) return sendError(ws, 'seul le MJ peut passer');
  if (room.phase === 'setup') {
    // en custom, si le Guide n'a pas défini son thème, le MJ force → thème du catalogue
    if (room.mode === 'custom' && !room.r.theme) {
      const theme = engine.pickTheme(THEMES, room.usedThemes);
      room.usedThemes.push(theme.id); room.r.theme = theme;
    }
    startClue(room);
  }
  else if (room.phase === 'clue') { if (!room.r.clue) room.r.clue = '—'; startGuessing(room); }
  else if (room.phase === 'guessing') showResults(room);
  else if (room.phase === 'results') nextRound(room);
  else sendError(ws, 'rien à passer ici');
}

// ---------------------------------------------------------------- machine à états
function nextRound(room) {
  purge(room);
  if (room.round >= room.rounds) return endGame(room);
  room.round++;
  const guideId = pickGuide(room);
  if (!guideId) return endGame(room);
  room.r = engine.createRound(guideId);
  room.r.locked = new Set();
  room.r.target = engine.pickTarget();
  if (room.mode === 'custom') {
    room.r.theme = null;               // le Guide l'écrira en phase setup
  } else {
    const theme = engine.pickTheme(THEMES, room.usedThemes);
    room.usedThemes.push(theme.id);
    room.r.theme = theme;
  }
  room.r.phase = 'setup';
  broadcastPhase(room, 'setup');       // annonce Guide + thème (cible au Guide seul)
}

function startClue(room) {
  room.r.phase = 'clue';
  broadcastPhase(room, 'clue');        // le Guide reçoit la cible
}

function onClue(ws, text) {
  const room = rooms.get(ws.room);
  if (!room || !room.r) return sendError(ws, 'aucun round en cours');
  const res = engine.validateClue(room.r, ws.id, text);
  if (!res.ok) return sendError(ws, res.error);
  room.r.clue = res.clue;
  startGuessing(room);
}

function startGuessing(room) {
  room.r.phase = 'guessing';
  broadcastPhase(room, 'guessing', { clue: room.r.clue });
}

// Curseur live d'un devineur → diffusé AU GUIDE seulement (couleur gérée côté front).
function onMove(ws, value) {
  const room = rooms.get(ws.room);
  if (!room || !room.r || room.r.phase !== 'guessing') return;
  const res = engine.validateGuess(room.r, ws.id, value);
  if (!res.ok) return;
  room.r.guesses.set(ws.id, res.value);          // dernière position connue
  const guide = room.players.get(room.r.guideId);
  if (guide) sendJson(guide.ws, { type: 'move', id: ws.id, value: res.value });
}

// Validation d'un devineur (= prêt).
function onGuess(ws, value) {
  const room = rooms.get(ws.room);
  if (!room || !room.r) return sendError(ws, 'aucun round en cours');
  const res = engine.validateGuess(room.r, ws.id, value);
  if (!res.ok) return sendError(ws, res.error);
  room.r.guesses.set(ws.id, res.value);
  room.r.locked.add(ws.id);
  const guide = room.players.get(room.r.guideId);
  if (guide) sendJson(guide.ws, { type: 'move', id: ws.id, value: res.value });
  roomBroadcast(room, { type: 'ready', ids: [...room.r.locked], of: guessersCount(room) });
  if (room.r.locked.size >= guessersCount(room)) showResults(room); // tous prêts
}

function showResults(room) {
  room.r.phase = 'results';
  const out = engine.computeResults(room.r);
  for (const gr of out.guessResults) { const p = room.players.get(gr.id); if (p) p.score += gr.points; }
  const guide = room.players.get(out.guideId);
  if (guide) guide.score += out.guidePoints;
  const guesses = out.guessResults.map((gr) => {
    const p = room.players.get(gr.id);
    return { id: gr.id, name: p ? p.name : '?', avatar: p ? p.avatar : cleanAvatar(null, '🙂'), value: gr.value, points: gr.points };
  });
  broadcastPhase(room, 'results', { target: out.target, clue: room.r.clue, guidePoints: out.guidePoints, guesses, scores: scoreboard(room) });
}

function endGame(room) {
  purge(room);
  room.phase = 'lobby';
  roomBroadcast(room, { type: 'phase', phase: 'end', podium: scoreboard(room) });
  sendRoomState(room);
}

// ---------------------------------------------------------------- départs
function onLeave(ws) {
  const room = rooms.get(ws.room);
  if (!room) return;
  room.players.delete(ws.id);
  if (room.r) { room.r.guesses.delete(ws.id); room.r.locked && room.r.locked.delete(ws.id); }
  if (room.players.size === 0) { rooms.delete(room.code); return; }
  if (ws.id === room.hostId) room.hostId = room.players.keys().next().value;

  if (room.phase !== 'lobby' && (room.players.size < CONFIG.MIN_PLAYERS || (room.r && ws.id === room.r.guideId))) {
    purge(room); room.phase = 'lobby';
    roomBroadcast(room, { type: 'error', message: room.players.size < CONFIG.MIN_PLAYERS ? 'plus assez de joueurs - retour au lobby' : 'le Guide est parti - retour au lobby' });
    sendRoomState(room);
    return;
  }
  sendRoomState(room);
  if (room.r && room.phase === 'guessing' && room.r.locked && room.r.locked.size >= guessersCount(room)) showResults(room);
}

// ---------------------------------------------------------------- helpers
function pickGuide(room) {
  const alive = room.order.filter((id) => room.players.has(id));
  return alive.length ? alive[(room.round - 1) % alive.length] : null;
}
const guessersCount = (room) => room.players.size - (room.players.has(room.r.guideId) ? 1 : 0);
function purge(room) { if (room.r) { room.r.guesses.clear(); room.r.locked && room.r.locked.clear(); } room.r = null; }
function scoreboard(room) { return [...room.players.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, score: p.score })).sort((a, b) => b.score - a.score); }

function broadcastPhase(room, phase, extra) {
  room.phase = phase;
  const r = room.r;
  const base = {
    type: 'phase', phase, mode: room.mode,
    guide: r.guideId, guideName: (room.players.get(r.guideId) || {}).name || '?',
    theme: r.theme, round: room.round, of: room.rounds,
    ...extra,
  };
  for (const p of room.players.values()) {
    const isHost = p.id === room.hostId;
    if ((phase === 'setup' || phase === 'clue') && p.id === r.guideId) sendJson(p.ws, { ...base, isHost, target: r.target });
    else sendJson(p.ws, { ...base, isHost });
  }
}

function sendRoomState(room) {
  const players = [...room.players.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, score: p.score, host: p.id === room.hostId }));
  for (const p of room.players.values()) sendJson(p.ws, { type: 'room', code: room.code, phase: room.phase, you: p.id, players });
}
function roomBroadcast(room, obj) { for (const p of room.players.values()) sendJson(p.ws, obj); }
function sendJson(ws, obj) { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); }
const sendError = (ws, message) => sendJson(ws, { type: 'error', message });

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => console.log(`demicercle-server à l'écoute sur :${PORT}`));
