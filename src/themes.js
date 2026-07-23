// Thèmes du Jeu du Demi-Cercle. Chaque thème définit l'axe du spectre :
// low = ce que 0 représente (gauche), high = ce que 100 représente (droite).
// Ajouter un thème = ajouter une ligne.
module.exports = [
  { id: 'villes',     label: 'Villes de France',     low: 'Trou paumé',       high: 'Ville de rêve' },
  { id: 'films',      label: 'Un film',              low: 'Nanar',            high: "Chef-d'œuvre" },
  { id: 'bouffe',     label: 'Un plat',              low: 'Dégueu',           high: 'Délicieux' },
  { id: 'animaux',    label: 'Un animal',            low: 'Flippant',         high: 'Trop mignon' },
  { id: 'metiers',    label: 'Un métier',            low: 'Sous-coté',        high: 'Sur-coté' },
  { id: 'jeuxvideo',  label: 'Un jeu vidéo',         low: 'Injouable',        high: 'GOTY' },
  { id: 'temperature',label: 'Une boisson',          low: 'Glaciale',         high: 'Brûlante' },
  { id: 'artistes',   label: 'Un artiste rap FR',    low: 'Oubliable',        high: 'Légendaire' },
  { id: 'peur',       label: 'Une situation',        low: 'Tranquille',       high: 'Terrifiante' },
  { id: 'utilite',    label: 'Un objet',             low: 'Inutile',          high: 'Indispensable' },
  { id: 'reseaux',    label: 'Un réseau social',     low: 'Mort',             high: 'Incontournable' },
  { id: 'sport',      label: 'Un sport',             low: 'Ennuyeux',         high: 'Palpitant' },
];
