// Thèmes du Jeu du Demi-Cercle. Chaque thème définit l'axe du spectre :
// low = ce que 0 représente (gauche), high = ce que 100 représente (droite).
// Ajouter un thème = ajouter une ligne.
module.exports = [
  // --- axes « communs », faciles à jouer -----------------------------------
  { id: 'taille',      label: 'Un objet',              low: 'Minuscule',     high: 'Énorme' },
  { id: 'prix',        label: 'Un achat',              low: 'Gratuit',       high: 'Hors de prix' },
  { id: 'vitesse',     label: 'Un moyen de transport', low: 'Lent',          high: 'Ultra rapide' },
  { id: 'temp',        label: 'Une boisson',           low: 'Glaciale',      high: 'Brûlante' },
  { id: 'age',         label: 'Une invention',         low: 'Antique',       high: 'Récente' },
  { id: 'celebrite',   label: 'Une personne connue',   low: 'Inconnu',       high: 'Star mondiale' },
  { id: 'sante',       label: 'Un aliment',            low: 'Malsain',       high: 'Healthy' },
  { id: 'danger',      label: 'Une activité',          low: 'Sans risque',   high: 'Mortelle' },
  { id: 'diff',        label: 'Une tâche',             low: 'Facile',        high: 'Impossible' },
  { id: 'villegrand',  label: 'Une ville',             low: 'Village',       high: 'Mégalopole' },
  { id: 'proprete',    label: 'Un lieu',               low: 'Crade',         high: 'Impeccable' },
  { id: 'bruit',       label: 'Un endroit',            low: 'Silencieux',    high: 'Assourdissant' },
  { id: 'legal',       label: 'Une action',            low: 'Légale',        high: 'Illégale' },
  { id: 'meteo',       label: 'Une journée',           low: 'Pluvieuse',     high: 'Ensoleillée' },
  { id: 'fort',        label: 'Un plat',               low: 'Fade',          high: 'Ultra épicé' },
  { id: 'poids',       label: 'Un animal',             low: 'Léger',         high: 'Massif' },

  // --- axes « qualité / avis », un peu plus subjectifs ---------------------
  { id: 'villes',      label: 'Villes de France',      low: 'Trou paumé',    high: 'Ville de rêve' },
  { id: 'films',       label: 'Un film',               low: 'Nanar',         high: "Chef-d'œuvre" },
  { id: 'bouffe',      label: 'Un plat',               low: 'Dégueu',        high: 'Délicieux' },
  { id: 'animaux',     label: 'Un animal',             low: 'Flippant',      high: 'Trop mignon' },
  { id: 'metiers',     label: 'Un métier',             low: 'Sous-coté',     high: 'Sur-coté' },
  { id: 'jeuxvideo',   label: 'Un jeu vidéo',          low: 'Injouable',     high: 'GOTY' },
  { id: 'artistes',    label: 'Un artiste rap FR',     low: 'Oubliable',     high: 'Légendaire' },
  { id: 'peur',        label: 'Une situation',         low: 'Tranquille',    high: 'Terrifiante' },
  { id: 'utilite',     label: 'Un objet',              low: 'Inutile',       high: 'Indispensable' },
  { id: 'reseaux',     label: 'Un réseau social',      low: 'Mort',          high: 'Incontournable' },
  { id: 'sport',       label: 'Un sport',              low: 'Ennuyeux',      high: 'Palpitant' },
  { id: 'musique',     label: 'Un style de musique',   low: 'Relaxant',      high: 'Intense' },
];
