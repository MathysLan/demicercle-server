# demicercle-server

Serveur arbitre WebSocket du **Jeu du Demi-Cercle** (inspiré de Wavelength).
Node.js + `ws`, rien d'autre. Le serveur est la seule autorité : il gère la
machine à états, les `setTimeout` des phases, le scoring — le front obéit.

```
lobby → setup → clue → guessing → results → (rotation du Guide) → … → end
```

Le cadran est un spectre **0..100** : 0 = pôle « low » (gauche), 100 = pôle
« high » (droite). Chaque thème définit cet axe (ex. *Villes de France* :
« Trou paumé » ↔ « Ville de rêve »).

## Sécurité (mindset data, zéro confiance client)

La **cible (`target`) n'est envoyée qu'au Guide** (message ciblé, phases `setup`
et `clue`). Les devineurs ne la reçoivent **qu'en phase `results`**. Un client
ne peut donc pas tricher en la lisant, et il ne calcule aucun score : tout est
fait serveur. La Map des votes (`round.guesses`) vit en RAM le temps du round
puis est purgée à la rotation → aucune accumulation mémoire.

## Lancer / tester

```bash
npm install
npm start          # port 8080 (ou $PORT)

# test d'intégration (partie complète à 3, rotation, sécurité de la cible) :
SETUP_MS=100 CLUE_MS=4000 GUESS_MS=4000 RESULTS_MS=150 PORT=8124 node src/server.js &
PORT=8124 node test.js
```

## Réglages (variables d'env)

| Var          | Défaut | Rôle                                            |
|--------------|--------|-------------------------------------------------|
| `SETUP_MS`   | 3000   | annonce du Guide + thème                         |
| `CLUE_MS`    | 30000  | le Guide réfléchit à son indice                  |
| `GUESS_MS`   | 25000  | les autres placent leur curseur                  |
| `RESULTS_MS` | 9000   | révélation de la cible + scores                  |
| `ROUNDS`     | 0      | nombre de rounds (0 = un tour complet = nb joueurs) |

## Payloads (JSON)

### Client → serveur
| Message | Quand |
|---------|-------|
| `{ action:'join', name, code?, avatar? }` | rejoindre / créer une room |
| `{ action:'start', rounds? }` | host, depuis le lobby |
| `{ action:'clue', text }` | Guide, phase `clue` |
| `{ action:'guess', value }` | devineur, phase `guessing` (0..100, réajustable) |

### Serveur → client
| Message | Contenu |
|---------|---------|
| `{ type:'room', code, phase, you, players[] }` | état du lobby |
| `{ type:'phase', phase:'setup', guide, guideName, theme, round, of, deadline, target? }` | `target` **au Guide seul** |
| `{ type:'phase', phase:'clue', …, target? }` | idem, `target` au Guide seul |
| `{ type:'phase', phase:'guessing', …, clue, deadline }` | l'indice, pour placer son curseur |
| `{ type:'phase', phase:'results', target, clue, guidePoints, guesses[], scores[], deadline }` | **cible révélée à tous** |
| `{ type:'phase', phase:'end', podium[] }` | fin de partie |
| `{ type:'guessed', count, of }` | progression des votes |
| `{ type:'error', message }` | refus / info |

`theme = { id, label, low, high }` · `guesses[] = { id, name, value, points }` ·
`scores[]`/`podium[] = { id, name, avatar, score }`.

## Scoring

`src/engine-demicercle.js` (fonctions pures) : un devineur marque selon la
distance à la cible — **±2 → 5 pts**, puis dégressif (±6 → 4, ±12 → 3, ±20 → 2,
±30 → 1, au-delà → 0). Le **Guide gagne la moyenne** (arrondie) des points de ses
devineurs : un bon indice met tout le monde près de la cible, et il en profite.

## Ajouter des thèmes

`src/themes.js` : une ligne `{ id, label, low, high }` par thème. C'est tout.

## Avatar (photo de profil)

Depuis le 2026-09-19, `avatar` dans le `join` est un objet, et c'est le même
objet qui repart dans toutes les listes de joueurs (salon, scores, podium…) :

```js
{ kind: 'emoji', emoji: '🦊' }
{ kind: 'image', emoji: '🦊', src: 'data:image/webp;base64,…' }   // la photo du profil
```

`src/avatar.js` le revalide (le client n'a aucune autorité) : data-URL **webp ou
png** seulement, **≤ 12 Ko décodés**, base64 canonique, signature du fichier
vérifiée (RIFF…WEBP / PNG). Refusé : SVG, tout autre type, image trop lourde,
structure inattendue, `kind` inconnu — l'image est alors écartée et le joueur
entre avec son emoji (défaut du jeu : 🙂). Seuls `kind`, `emoji` et `src`
sont recopiés. L'image n'est ni décodée ni réencodée : gardée telle quelle.
Un ancien client qui envoie une simple chaîne (un emoji) reste accepté.

⚠️ `avatar.js` est le même fichier dans les six serveurs qui reçoivent une
identité (imitation, demicercle, ban, precision, passeur, qui-ment).

Tests : `node test-avatar.js` (validation, avec de vraies images dans
`test-fixtures/`) et le test WebSocket réel :

```
PORT=8124 node src/server.js &
PORT=8124 node test-avatar-ws.js
```
