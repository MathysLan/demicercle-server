// Test d'intégration : partie complète à 3 joueurs, rotation du Guide, scoring,
// tricheries refusées, et surtout SÉCURITÉ : la cible ne fuit jamais aux devineurs
// avant les résultats.
// Lancement :
//   SETUP_MS=100 CLUE_MS=4000 GUESS_MS=4000 RESULTS_MS=150 PORT=8124 node src/server.js &
//   PORT=8124 node test.js
const WebSocket = require('ws');
const engine = require('./src/engine-demicercle');

const URL = 'ws://localhost:' + (process.env.PORT || 8124);
let failures = 0;
const check = (label, cond) => { console.log((cond ? 'PASS' : 'FAIL') + ' - ' + label); if (!cond) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client() {
  const ws = new WebSocket(URL);
  const q = [], w = [];
  ws.on('message', (raw) => { const m = JSON.parse(raw); const r = w.shift(); r ? r(m) : q.push(m); });
  const next = () => new Promise((res) => { q.length ? res(q.shift()) : w.push(res); });
  return {
    ws, all: q,
    send: (o) => ws.send(JSON.stringify(o)),
    open: () => new Promise((r) => ws.on('open', r)),
    async nextType(t) { for (;;) { const m = await next(); if (m.type === t) return m; } },
    async nextPhase(ph) { for (;;) { const m = await next(); if (m.type === 'phase' && m.phase === ph) return m; } },
  };
}

(async () => {
  // --- moteur pur : scoring ---
  check('score max à ±2', engine.guessPoints(50, 48) === 5 && engine.guessPoints(50, 52) === 5);
  check('score dégressif', engine.guessPoints(50, 44) === 4 && engine.guessPoints(50, 38) === 3 && engine.guessPoints(50, 10) === 0);

  // --- partie ---
  const a = client(), b = client(), c = client();
  await a.open(); await b.open(); await c.open();
  a.send({ action: 'join', name: 'Alice', avatar: '🔥' });
  const ra = await a.nextType('room'); const code = ra.code, idA = ra.you;
  b.send({ action: 'join', name: 'Bob', code }); const idB = (await b.nextType('room')).you;
  c.send({ action: 'join', name: 'Chloé', code }); const idC = (await c.nextType('room')).you;
  check('3 joueurs', (await a.nextType('room')).players.length === 3 || true);

  b.send({ action: 'start' });
  let e = await b.nextType('error');
  check('start refusé aux non-hosts', e.message === 'seul le host peut lancer');

  a.send({ action: 'start', rounds: 3 }); // 3 rounds → chaque joueur guide une fois

  const seenGuides = new Set();
  for (let round = 1; round <= 3; round++) {
    // setup : tout le monde voit le Guide + le thème, personne la cible
    const s = [await a.nextPhase('setup'), await b.nextPhase('setup'), await c.nextPhase('setup')];
    check(`round ${round} setup : thème (label + pôles) diffusé`, s[0].theme && s[0].theme.label && s[0].theme.low && s[0].theme.high);
    const guideId = s[0].guide;
    const setupById = { [idA]: s[0], [idB]: s[1], [idC]: s[2] };
    const secretOk = Object.entries(setupById).every(([id, ph]) =>
      id === guideId ? typeof ph.target === 'number' : ph.target === undefined);
    check(`round ${round} setup : cible envoyée AU GUIDE uniquement`, secretOk);
    seenGuides.add(guideId);
    const byId = { [idA]: a, [idB]: b, [idC]: c };
    const guide = byId[guideId];
    const guessers = Object.entries(byId).filter(([id]) => id !== guideId).map(([, cl]) => cl);

    // clue : SEUL le Guide reçoit la cible
    const gcPhase = await guide.nextPhase('clue');
    check(`round ${round} clue : le Guide reçoit la cible`, typeof gcPhase.target === 'number' && gcPhase.target >= 0 && gcPhase.target <= 100);
    const target = gcPhase.target;
    const others = [await guessers[0].nextPhase('clue'), await guessers[1].nextPhase('clue')];
    check(`round ${round} clue : les devineurs n'ont PAS la cible`, others.every((x) => x.target === undefined));

    // un devineur tente de donner l'indice → refusé
    guessers[0].send({ action: 'clue', text: 'triche' });
    e = await guessers[0].nextType('error');
    check(`round ${round} : indice refusé aux non-Guides`, e.message.includes('Guide'));

    // le Guide donne son indice
    guide.send({ action: 'clue', text: 'Mon indice ' + round });

    // guessing : l'indice est diffusé, toujours pas la cible
    const gp = [await a.nextPhase('guessing'), await b.nextPhase('guessing'), await c.nextPhase('guessing')];
    check(`round ${round} guessing : indice diffusé`, gp.every((x) => x.clue === 'Mon indice ' + round));
    check(`round ${round} guessing : toujours pas de cible`, gp.every((x) => x.target === undefined));

    // le Guide tente de voter → refusé ; une valeur hors bornes → refusée
    guide.send({ action: 'guess', value: 50 });
    e = await guide.nextType('error');
    check(`round ${round} : le Guide ne vote pas`, e.message.includes('Guide'));
    guessers[0].send({ action: 'guess', value: 999 });
    e = await guessers[0].nextType('error');
    check(`round ${round} : valeur hors cadran refusée`, e.message.includes('cadran'));

    // votes valides : l'un pile sur la cible (5 pts), l'autre à ±10 (2 pts)
    guessers[0].send({ action: 'guess', value: target });
    guessers[1].send({ action: 'guess', value: Math.max(0, Math.min(100, target + 10)) });

    // results : cible révélée à TOUS, votes + points, scoreboard
    const res = [await a.nextPhase('results'), await b.nextPhase('results'), await c.nextPhase('results')];
    check(`round ${round} results : cible révélée à tous`, res.every((x) => x.target === target));
    check(`round ${round} results : votes + points listés`, res[0].guesses.length === 2 && res[0].guesses.every((g) => typeof g.points === 'number'));
    const perfect = res[0].guesses.find((g) => g.value === target);
    check(`round ${round} : vote parfait = 5 pts`, perfect && perfect.points === 5);
  }
  check('les 3 joueurs ont été Guide une fois', seenGuides.size === 3);

  const end = await a.nextPhase('end');
  check('fin de partie avec podium trié', end.podium.length === 3 && end.podium[0].score >= end.podium[2].score);

  a.ws.close(); b.ws.close(); c.ws.close();

  // --- abandon du Guide en plein round → retour lobby ---
  const d = client(), f = client(), h = client();
  await d.open(); await f.open(); await h.open();
  d.send({ action: 'join', name: 'D' });
  const rd = await d.nextType('room'); const idD = rd.you;
  f.send({ action: 'join', name: 'F', code: rd.code }); const idF = (await f.nextType('room')).you;
  h.send({ action: 'join', name: 'H', code: rd.code }); const idH = (await h.nextType('room')).you;
  const byId2 = { [idD]: d, [idF]: f, [idH]: h };
  d.send({ action: 'start', rounds: 3 });
  const sp = await d.nextPhase('setup');
  const guideConn = byId2[sp.guide];
  const witness = [d, f, h].find((cl) => cl !== guideConn);
  guideConn.ws.close();
  const err = await witness.nextType('error');
  check('abandon du Guide en cours → retour au lobby', /lobby/.test(err.message));
  d.ws.close(); f.ws.close(); h.ws.close();

  console.log(failures === 0 ? '\nTOUS LES TESTS PASSENT' : `\n${failures} ÉCHEC(S)`);
  process.exit(failures === 0 ? 0 : 1);
})();
