// Données du jeu : étages, monstres, arts d'épée, boutique.
// Tout est « data-driven » : ajoute un étage ou un monstre ici sans toucher au moteur.

const TILE = 32;

// ---------------------------------------------------------------------------
// Arts d'épée (compétences). mult = multiplicateur d'attaque par coup.
// delay = « délai post-technique » : le joueur est figé après l'art d'épée.
// ---------------------------------------------------------------------------
const SKILLS = {
  slash: { id: 'slash', name: 'Coup simple', key: 'Clic', level: 1, mult: 1.0, hits: 1, range: 56, arc: 110, cd: 0.45, delay: 0, color: '#cfd8e3' },
  s1: { id: 's1', name: 'Taille Verticale', key: '1', level: 1, mult: 2.2, hits: 1, range: 64, arc: 60, cd: 4, delay: 0.3, color: '#4cc9ff' },
  s2: { id: 's2', name: 'Croix Stellaire', key: '2', level: 3, mult: 1.6, hits: 2, range: 64, arc: 90, cd: 7, delay: 0.45, color: '#ffd23f' },
  s3: { id: 's3', name: "Tourbillon d'Acier", key: '3', level: 6, mult: 1.8, hits: 1, range: 80, arc: 360, cd: 10, delay: 0.6, color: '#ff5fc8' },
  s4: { id: 's4', name: 'Élan Fulgurant', key: '4', level: 10, mult: 3.0, hits: 1, range: 40, arc: 360, cd: 14, delay: 0.5, color: '#5dff8f', dash: 170 },
  s5: { id: 's5', name: 'Danse des Étoiles', key: '5', level: 15, mult: 1.2, hits: 6, range: 70, arc: 130, cd: 25, delay: 0.9, color: '#ffffff' },
};

// ---------------------------------------------------------------------------
// Équipement : paliers d'arme et d'armure achetables en ville.
// ---------------------------------------------------------------------------
const WEAPONS = [
  { name: 'Lame de fer', atk: 0, cost: 0 },
  { name: "Lame d'acier", atk: 6, cost: 150 },
  { name: 'Lame runique', atk: 14, cost: 500 },
  { name: "Lame d'aether", atk: 26, cost: 1400 },
  { name: 'Lame céleste', atk: 42, cost: 3500 },
  { name: 'Éclat du Zénith', atk: 65, cost: 8000 },
];

const ARMORS = [
  { name: 'Tunique de toile', def: 0, hp: 0, cost: 0 },
  { name: 'Veste de cuir', def: 4, hp: 30, cost: 120 },
  { name: 'Cotte de mailles', def: 9, hp: 70, cost: 450 },
  { name: 'Armure runique', def: 16, hp: 130, cost: 1300 },
  { name: "Plastron d'aether", def: 26, hp: 220, cost: 3200 },
  { name: 'Égide céleste', def: 40, hp: 350, cost: 7500 },
];

const POTION = { name: 'Potion de soin', heal: 0.45, cost: 25 };

// ---------------------------------------------------------------------------
// Monstres. Les stats de base sont multipliées par l'échelle de l'étage.
// ---------------------------------------------------------------------------
const MONSTERS = {
  // Étage 1 — Plaines d'Émeraude
  boar: { name: 'Sanglier azur', hp: 60, atk: 8, def: 1, speed: 70, xp: 14, col: 6, radius: 14, color: '#4f8bd6', aggressive: false, range: 26, atkCd: 1.4, shape: 'boar' },
  wolf: { name: 'Loup des plaines', hp: 80, atk: 11, def: 2, speed: 95, xp: 20, col: 9, radius: 14, color: '#9aa3ad', aggressive: true, range: 26, atkCd: 1.2, shape: 'wolf' },
  // Étage 2 — Forêt Murmurante
  wasp: { name: 'Frelon colosse', hp: 120, atk: 16, def: 3, speed: 120, xp: 34, col: 14, radius: 12, color: '#e8c33a', aggressive: true, range: 24, atkCd: 1.0, shape: 'wasp' },
  mossgolem: { name: 'Golem de mousse', hp: 260, atk: 22, def: 8, speed: 55, xp: 50, col: 22, radius: 18, color: '#4c8a3c', aggressive: false, range: 30, atkCd: 1.8, shape: 'golem' },
  // Étage 3 — Dunes d'Ossuaire
  skeleton: { name: 'Squelette errant', hp: 220, atk: 28, def: 7, speed: 85, xp: 70, col: 28, radius: 14, color: '#e9e4d4', aggressive: true, range: 28, atkCd: 1.2, shape: 'skeleton' },
  scarab: { name: 'Scarabée de sable', hp: 300, atk: 24, def: 14, speed: 75, xp: 80, col: 32, radius: 16, color: '#b5793a', aggressive: true, range: 26, atkCd: 1.4, shape: 'beetle' },
  // Étage 4 — Marais Brumeux
  lizard: { name: 'Homme-lézard', hp: 420, atk: 38, def: 12, speed: 100, xp: 120, col: 45, radius: 15, color: '#3fa37a', aggressive: true, range: 30, atkCd: 1.1, shape: 'lizard' },
  wisp: { name: 'Feu follet', hp: 260, atk: 46, def: 6, speed: 130, xp: 110, col: 40, radius: 11, color: '#9ff6ff', aggressive: true, range: 26, atkCd: 1.0, shape: 'wisp' },
  // Étage 5 — Jardins de Cristal
  knight: { name: 'Chevalier déchu', hp: 700, atk: 55, def: 22, speed: 90, xp: 200, col: 70, radius: 16, color: '#7a6cff', aggressive: true, range: 32, atkCd: 1.2, shape: 'knight' },
  drakeling: { name: 'Wyverneau prismatique', hp: 560, atk: 62, def: 16, speed: 115, xp: 190, col: 65, radius: 16, color: '#e86bff', aggressive: true, range: 30, atkCd: 1.0, shape: 'drake' },
};

const BOSSES = {
  1: { name: 'Grokk, Roi Sanglier', hp: 2200, atk: 22, def: 4, speed: 80, xp: 600, col: 300, radius: 34, color: '#2d5fa8', range: 48, atkCd: 1.6, shape: 'boar' },
  2: { name: 'Reine Ruche Vrombissante', hp: 4500, atk: 36, def: 8, speed: 95, xp: 1300, col: 600, radius: 32, color: '#f0a81c', range: 46, atkCd: 1.3, shape: 'wasp' },
  3: { name: "L'Ossuaire Vivant", hp: 8000, atk: 52, def: 14, speed: 75, xp: 2400, col: 1000, radius: 38, color: '#f5efe0', range: 52, atkCd: 1.5, shape: 'skeleton' },
  4: { name: 'Hydre des Brumes', hp: 13000, atk: 70, def: 20, speed: 85, xp: 4200, col: 1700, radius: 40, color: '#2f8f6a', range: 56, atkCd: 1.3, shape: 'lizard' },
  5: { name: "Le Gardien de l'Aether", hp: 22000, atk: 95, def: 30, speed: 95, xp: 8000, col: 3000, radius: 42, color: '#b9a8ff', range: 60, atkCd: 1.2, shape: 'knight' },
};

// ---------------------------------------------------------------------------
// Étages de la tour. theme = palette utilisée par le client pour le rendu.
// ---------------------------------------------------------------------------
const FLOORS = {
  1: { name: "Plaines d'Émeraude", town: 'Bourg-Aube', monsters: ['boar', 'wolf'], seed: 1101,
    theme: { grass: '#4f9a4a', grass2: '#58a653', tree: '#2c6b31', water: '#3d7fc4', path: '#b9a06a', town: '#9b9184', wall: '#5d554b', arena: '#6e6458', rock: '#7d7d7d' } },
  2: { name: 'Forêt Murmurante', town: 'Sylvebourg', monsters: ['wasp', 'mossgolem'], seed: 2202,
    theme: { grass: '#2f6b3a', grass2: '#37763f', tree: '#173d22', water: '#2b6a8a', path: '#7a6346', town: '#86796a', wall: '#4b4137', arena: '#5a4e40', rock: '#5f6660' } },
  3: { name: "Dunes d'Ossuaire", town: 'Halte-Sable', monsters: ['skeleton', 'scarab'], seed: 3303,
    theme: { grass: '#d8bf82', grass2: '#ceb576', tree: '#8a6f3c', water: '#4aa3a0', path: '#c39a5a', town: '#b7a37e', wall: '#7c6540', arena: '#9e8558', rock: '#a08a64' } },
  4: { name: 'Marais Brumeux', town: 'Port-Vase', monsters: ['lizard', 'wisp'], seed: 4404,
    theme: { grass: '#47604a', grass2: '#4e6a50', tree: '#24382a', water: '#3c5a52', path: '#6b5e48', town: '#77746a', wall: '#3f3c36', arena: '#514d44', rock: '#5c6058' } },
  5: { name: 'Jardins de Cristal', town: 'Cité-Prisme', monsters: ['knight', 'drakeling'], seed: 5505,
    theme: { grass: '#5c5a9e', grass2: '#6563aa', tree: '#3a2f7a', water: '#7fd4ff', path: '#b6a6e8', town: '#8c88b8', wall: '#4a4380', arena: '#6a62a8', rock: '#a99ce6' } },
};


// ---------------------------------------------------------------------------
// Races jouables. Chaque champ est un modificateur (1 = neutre) :
//   hp, atk : multiplicateurs · def : bonus fixe · speed : vitesse de déplacement
//   cd : temps de recharge des arts d'épée · crit : chance de critique en plus
//   critMul : dégâts critiques · regen : régénération hors combat
//   potion : efficacité des potions · xp, col : gains · shop : prix de l'équipement
// look : couleurs et traits utilisés par le client pour dessiner le personnage.
// ---------------------------------------------------------------------------
const NEUTRAL = { hp: 1, atk: 1, def: 0, speed: 1, cd: 1, crit: 0, critMul: 1.6, regen: 1, potion: 1, xp: 1, col: 1, shop: 1 };
const RACES = {
  humain: {
    name: 'Humain', title: 'Polyvalent',
    desc: "Les bâtisseurs des cités de la tour. Ils apprennent vite et savent faire fructifier leurs trouvailles.",
    perks: ['+10 % d\'expérience', '+10 % de Col gagnés'],
    mods: { ...NEUTRAL, xp: 1.1, col: 1.1 },
    look: { skin: '#f0d2b0', hair: '#4a3020', coat: '#2a3a5c', accent: '#7fb2ff', feature: 'none' },
  },
  sylvain: {
    name: 'Sylvain', title: 'Agile',
    desc: "Peuple des canopées, aux oreilles effilées. Rapides comme le vent, ils enchaînent les techniques sans répit.",
    perks: ['+12 % de vitesse', '-15 % de recharge des arts d\'épée', '-10 % de PV'],
    mods: { ...NEUTRAL, speed: 1.12, cd: 0.85, hp: 0.9 },
    look: { skin: '#f3e0c4', hair: '#e8e0a0', coat: '#2f5a36', accent: '#8fe39a', feature: 'elf' },
  },
  nain: {
    name: 'Nain des Forges', title: 'Robuste',
    desc: "Forgerons des étages souterrains. Trapus et endurants, ils connaissent la valeur d'une bonne armure.",
    perks: ['+20 % de PV', '+4 DEF', '-15 % sur l\'équipement', '-8 % de vitesse'],
    mods: { ...NEUTRAL, hp: 1.2, def: 4, shop: 0.85, speed: 0.92 },
    look: { skin: '#e8b894', hair: '#b5532a', coat: '#5c3a22', accent: '#ffb35c', feature: 'dwarf' },
  },
  draconide: {
    name: 'Draconide', title: 'Puissant',
    desc: "Descendants des wyvernes des hauts étages. Leurs écailles brûlent d'une force brute.",
    perks: ['+15 % d\'attaque', '+5 % de PV', '-2 DEF', 'Régénération réduite'],
    mods: { ...NEUTRAL, atk: 1.15, hp: 1.05, def: -2, regen: 0.7 },
    look: { skin: '#c8553d', hair: '#2a1a1a', coat: '#3d1f1f', accent: '#ff7a4a', feature: 'horns' },
  },
  felys: {
    name: 'Félys', title: 'Précis',
    desc: "Chasseurs félins des dunes. Ils frappent rarement au hasard : chaque coup vise un point faible.",
    perks: ['+12 % de chance de critique', 'Critiques ×1,9 (au lieu de ×1,6)', '+5 % de vitesse', '-5 % d\'attaque'],
    mods: { ...NEUTRAL, crit: 0.12, critMul: 1.9, speed: 1.05, atk: 0.95 },
    look: { skin: '#e9c79a', hair: '#d98c3a', coat: '#4a3a5c', accent: '#ffd23f', feature: 'cat' },
  },
  ondin: {
    name: 'Ondin', title: 'Résilient',
    desc: "Gardiens des lacs suspendus. L'eau qui coule dans leurs veines referme leurs blessures.",
    perks: ['Régénération ×2,5', 'Potions +30 % plus efficaces', '+5 % de PV', '-5 % d\'attaque'],
    mods: { ...NEUTRAL, regen: 2.5, potion: 1.3, hp: 1.05, atk: 0.95 },
    look: { skin: '#8fd3e0', hair: '#1f6f8b', coat: '#1d3e52', accent: '#7ff0ff', feature: 'fins' },
  },
};
const DEFAULT_RACE = 'humain';

const MAX_FLOOR = Object.keys(FLOORS).length;

function xpToNext(level) {
  return Math.floor(50 * Math.pow(level, 1.6));
}

module.exports = { RACES, DEFAULT_RACE, TILE, SKILLS, WEAPONS, ARMORS, POTION, MONSTERS, BOSSES, FLOORS, MAX_FLOOR, xpToNext };
