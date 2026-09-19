const WebSocket = require('ws');
const URL = 'ws://localhost:' + (process.env.PORT || 8124);
let f = 0; const check = (l, c) => { console.log((c ? 'PASS' : 'FAIL') + ' - ' + l); if (!c) f++; };
function client() {
  const ws = new WebSocket(URL); const q = [], w = [];
  ws.on('message', (raw) => { const m = JSON.parse(raw); const r = w.shift(); r ? r(m) : q.push(m); });
  const next = () => new Promise((res) => { q.length ? res(q.shift()) : w.push(res); });
  return { ws, send: (o) => ws.send(JSON.stringify(o)), open: () => (ws.readyState === 1 ? Promise.resolve() : new Promise((r) => ws.once('open', r))),
    async nextType(t) { for (;;) { const m = await next(); if (m.type === t) return m; } },
    async nextPhase(p) { for (;;) { const m = await next(); if (m.type === 'phase' && m.phase === p) return m; } } };
}
(async () => {
  const a = client(), b = client();
  await a.open(); await b.open();
  a.send({ action: 'join', name: 'A' }); const ra = await a.nextType('room'); const idA = ra.you;
  b.send({ action: 'join', name: 'B', code: ra.code }); const idB = (await b.nextType('room')).you;
  a.send({ action: 'start', rounds: 1, mode: 'custom' });
  const s = [await a.nextPhase('setup'), await b.nextPhase('setup')];
  check('mode custom transmis', s[0].mode === 'custom');
  check('setup custom : pas de thème imposé', s.every((x) => x.theme === null));
  const guideId = s[0].guide;
  const guide = guideId === idA ? a : b, other = guideId === idA ? b : a;

  other.send({ action: 'theme', label: 'x', low: 'y', high: 'z' });
  let e = await other.nextType('error');
  check('thème refusé aux non-Guides', e.message.includes('Guide'));

  guide.send({ action: 'theme', label: '', low: 'a', high: 'b' });
  e = await guide.nextType('error');
  check('thème incomplet refusé', /extrémités|thème/.test(e.message));

  guide.send({ action: 'theme', label: 'Une ville', low: 'Village', high: 'Mégalopole' });
  const clue = [await a.nextPhase('clue'), await b.nextPhase('clue')];
  check('thème custom appliqué (label + pôles)', clue[0].theme.label === 'Une ville' && clue[0].theme.low === 'Village' && clue[0].theme.high === 'Mégalopole');
  check('cible toujours au Guide seul (pas choisie par lui)', (guideId === idA ? clue[0].target : clue[1].target) >= 0);

  a.ws.close(); b.ws.close();
  console.log(f === 0 ? '\nTOUS LES TESTS PASSENT' : `\n${f} ECHEC(S)`);
  process.exit(f === 0 ? 0 : 1);
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
