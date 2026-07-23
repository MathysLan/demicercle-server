// Moteur du Jeu du Demi-Cercle (inspiré de Wavelength). Fonctions PURES :
// un état entre, un résultat sort. Aucun socket, aucun timer, aucune mutation
// cachée — c'est le seul endroit où vivent les règles, et il est 100% testable.
//
// Le cadran est un spectre 0..100 : 0 = pôle « low » (gauche), 100 = pôle « high »
// (droite). Un round : un Guide voit une cible secrète + un thème, donne un indice
// textuel ; les autres placent leur curseur ; on score selon la distance à la cible.

// --- état d'un round -------------------------------------------------------
// La Map `guesses` stocke les votes du round EN RAM (playerId -> valeur 0..100).
// Elle est vidée à chaque rotation → aucune accumulation mémoire.
function createRound(guideId) {
  return {
    phase: 'setup',   // setup → clue → guessing → results
    guideId,
    theme: null,      // { id, label, low, high }
    target: null,     // 0..100, SECRET : n'est envoyé qu'au Guide, jamais aux devineurs avant results
    clue: null,       // l'indice textuel du Guide
    guesses: new Map(), // playerId -> value (0..100)
  };
}

// Cible aléatoire entière 0..100.
const pickTarget = (rng = Math.random) => Math.round(rng() * 100);

// Thème non encore vu (repli : catalogue complet si tout a été joué).
function pickTheme(themes, usedIds, rng = Math.random) {
  let pool = themes.filter((t) => !usedIds.includes(t.id));
  if (!pool.length) pool = themes;
  return pool[Math.floor(rng() * pool.length)];
}

// Validation de l'indice du Guide (phase clue).
function validateClue(round, playerId, text) {
  if (round.phase !== 'clue') return fail("ce n'est pas la phase d'indice");
  if (playerId !== round.guideId) return fail("seul le Guide donne l'indice");
  const clue = String(text || '').trim().slice(0, 80);
  if (!clue) return fail('indice vide');
  return { ok: true, clue };
}

// Validation d'un vote (phase guessing). Le Guide ne vote pas.
function validateGuess(round, playerId, value) {
  if (round.phase !== 'guessing') return fail("ce n'est pas la phase de vote");
  if (playerId === round.guideId) return fail('le Guide ne vote pas');
  const v = Number(value);
  if (!Number.isFinite(v) || v < 0 || v > 100) return fail('valeur hors du cadran (0-100)');
  return { ok: true, value: Math.round(v) };
}

// Points d'un devineur selon la distance à la cible : max à ±2, dégressif ensuite.
function guessPoints(target, value) {
  const d = Math.abs(target - value);
  if (d <= 2) return 5;
  if (d <= 6) return 4;
  if (d <= 12) return 3;
  if (d <= 20) return 2;
  if (d <= 30) return 1;
  return 0;
}

// Résultats du round : points de chaque devineur + points du Guide.
// Le Guide gagne la MOYENNE (arrondie) des points de ses devineurs : un bon
// indice met tout le monde près de la cible, et le Guide en profite.
function computeResults(round) {
  const target = round.target;
  const guessResults = [];
  let sum = 0;
  for (const [id, value] of round.guesses) {
    const points = guessPoints(target, value);
    guessResults.push({ id, value, points });
    sum += points;
  }
  const n = guessResults.length;
  const guidePoints = n ? Math.round(sum / n) : 0;
  return { target, clue: round.clue, guideId: round.guideId, guessResults, guidePoints };
}

const fail = (error) => ({ ok: false, error });

module.exports = {
  createRound, pickTarget, pickTheme,
  validateClue, validateGuess, guessPoints, computeResults,
};
