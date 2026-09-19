// Test d'intégration (boucle SANS timer, pilotée par le MJ) : partie complète,
// curseurs live diffusés AU GUIDE SEUL, prêt/pas-prêt, sécurité de la cible,
// tricheries refusées, abandon du Guide.
// Lancement : PORT=8124 node src/server.js &  puis  PORT=8124 node test.js
const WebSocket = require('ws');
const engine = require('./src/engine-demicercle');

const URL = 'ws://localhost:' + (process.env.PORT || 8124);
let failures = 0;
const check = (l, c) => { console.log((c ? 'PASS' : 'FAIL') + ' - ' + l); if (!c) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client() {
  const ws = new WebSocket(URL);
  const q = [], w = [];
  ws.on('message', (raw) => { const m = JSON.parse(raw); const r = w.shift(); r ? r(m) : q.push(m); });
  const next = () => new Promise((res) => { q.length ? res(q.shift()) : w.push(res); });
  return {
    ws, q,
    send: (o) => ws.send(JSON.stringify(o)),
    open: () => (ws.readyState === 1 ? Promise.resolve() : new Promise((r) => ws.once('open', r))),
    hasType: (t) => q.some((m) => m.type === t),
    async nextType(t) { for (;;) { const m = await next(); if (m.type === t) return m; } },
    async nextPhase(p) { for (;;) { const m = await next(); if (m.type === 'phase' && m.phase === p) return m; } },
  };
}

(async () => {
  check('score ±2 = 5', engine.guessPoints(50, 48) === 5);
  check('score dégressif', engine.guessPoints(50, 44) === 4 && engine.guessPoints(50, 10) === 0);

  const a = client(), b = client(), c = client();
  await a.open(); await b.open(); await c.open();
  a.send({ action: 'join', name: 'Alice', avatar: '🔥' });
  const ra = await a.nextType('room'); const code = ra.code, idA = ra.you;
  b.send({ action: 'join', name: 'Bob', code }); const idB = (await b.nextType('room')).you;
  c.send({ action: 'join', name: 'Chloé', code }); const idC = (await c.nextType('room')).you;
  const byId = { [idA]: a, [idB]: b, [idC]: c };

  c.send({ action: 'next' });
  let e = await c.nextType('error');
  check("'next' refusé aux non-MJ", e.message.includes('MJ'));

  a.send({ action: 'start', rounds: 1 });

  // setup : cible au Guide seul, PAS de timer (rien ne bouge sans le MJ)
  const s = [await a.nextPhase('setup'), await b.nextPhase('setup'), await c.nextPhase('setup')];
  const guideId = s[0].guide;
  const setupById = { [idA]: s[0], [idB]: s[1], [idC]: s[2] };
  check('setup : cible au Guide uniquement', Object.entries(setupById).every(([id, ph]) => id === guideId ? typeof ph.target === 'number' : ph.target === undefined));
  check('setup : flag isHost présent', typeof s.find((x) => true).isHost === 'boolean');
  await sleep(300);
  check('aucune avance automatique sans le MJ', a.q.filter((m) => m.type === 'phase').length === 0);

  // MJ passe → clue
  a.send({ action: 'next' });
  const gc = [await a.nextPhase('clue'), await b.nextPhase('clue'), await c.nextPhase('clue')];
  const clueById = { [idA]: gc[0], [idB]: gc[1], [idC]: gc[2] };
  check('clue : cible au Guide, pas aux devineurs', Object.entries(clueById).every(([id, ph]) => id === guideId ? typeof ph.target === 'number' : ph.target === undefined));
  const target = clueById[guideId].target;
  const guide = byId[guideId];
  const guessers = Object.entries(byId).filter(([id]) => id !== guideId).map(([, cl]) => cl);

  guessers[0].send({ action: 'clue', text: 'triche' });
  e = await guessers[0].nextType('error');
  check('indice refusé aux non-Guides', e.message.includes('Guide'));

  guide.send({ action: 'clue', text: 'Tourcoing' });
  const gp = [await a.nextPhase('guessing'), await b.nextPhase('guessing'), await c.nextPhase('guessing')];
  check('guessing : indice diffusé, pas la cible', gp.every((x) => x.clue === 'Tourcoing' && x.target === undefined));

  // curseur live d'un devineur → le GUIDE le reçoit, PAS l'autre devineur
  guessers[0].send({ action: 'move', value: 33 });
  const mv = await guide.nextType('move');
  check('curseur live reçu par le Guide', mv.value === 33 && mv.id);
  await sleep(150);
  check('curseur live PAS diffusé aux autres devineurs', !guessers[1].hasType('move'));

  // le Guide ne vote pas
  guide.send({ action: 'guess', value: 50 });
  e = await guide.nextType('error');
  check('le Guide ne vote pas', e.message.includes('Guide'));

  // validations (prêt) : progression + résultats quand tous prêts
  guessers[0].send({ action: 'guess', value: target });          // pile → 5 pts
  const rd = await a.nextType('ready');
  check('progression des prêts diffusée', rd.ids.length === 1 && rd.of === 2);
  await sleep(50);
  check('pas de résultats tant que tout le monde n\'a pas validé', !a.hasType('phase') || a.q.filter((m) => m.type === 'phase').length === 0);
  guessers[1].send({ action: 'guess', value: Math.min(100, target + 10) }); // ±10 → 2 pts

  const res = [await a.nextPhase('results'), await b.nextPhase('results'), await c.nextPhase('results')];
  check('results : cible révélée à tous', res.every((x) => x.target === target));
  const perfect = res[0].guesses.find((g) => g.value === target);
  check('vote parfait = 5 pts', perfect && perfect.points === 5);
  check('résultats incluent avatars + couleurs (avatar présent)', res[0].guesses.every((g) => g.avatar));

  // MJ passe depuis results → fin (rounds:1)
  await sleep(200);
  check('results attend le MJ', a.q.filter((m) => m.type === 'phase').length === 0);
  a.send({ action: 'next' });
  const end = await a.nextPhase('end');
  check('fin de partie + podium', end.podium.length === 3);

  a.ws.close(); b.ws.close(); c.ws.close();

  // abandon du Guide → lobby
  const d = client(), f = client(), h = client();
  await d.open(); await f.open(); await h.open();
  d.send({ action: 'join', name: 'D' }); const rd2 = await d.nextType('room'); const idD = rd2.you;
  f.send({ action: 'join', name: 'F', code: rd2.code }); const idF = (await f.nextType('room')).you;
  h.send({ action: 'join', name: 'H', code: rd2.code }); const idH = (await h.nextType('room')).you;
  const byId2 = { [idD]: d, [idF]: f, [idH]: h };
  d.send({ action: 'start', rounds: 3 });
  const sp = await d.nextPhase('setup');
  const guideConn = byId2[sp.guide];
  const witness = [d, f, h].find((cl) => cl !== guideConn);
  guideConn.ws.close();
  e = await witness.nextType('error');
  check('abandon du Guide → retour au lobby', /lobby/.test(e.message));
  d.ws.close(); f.ws.close(); h.ws.close();

  console.log(failures === 0 ? '\nTOUS LES TESTS PASSENT' : `\n${failures} ÉCHEC(S)`);
  process.exit(failures === 0 ? 0 : 1);
})();
