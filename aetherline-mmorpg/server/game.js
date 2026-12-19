// Moteur de jeu côté serveur : le serveur fait autorité sur tout
// (positions, dégâts, expérience, objets). Les clients n'envoient que des intentions.

const {
  RACES, DEFAULT_RACE, TILE, SKILLS, WEAPONS, ARMORS, POTION, MONSTERS, BOSSES, FLOORS, MAX_FLOOR, xpToNext,
} = require('./data');
const { generateFloorMap, tileAt, moveWithCollision } = require('./map');

const TICK = 1 / 20;
const PLAYER_RADIUS = 12;
const PLAYER_SPEED = 165;
const MAX_PARTY = 6;
const MAX_POTIONS = 20;

const rand = (a, b) => a + Math.random() * (b - a);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const inRect = (p, r) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
const angleDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

class Game {
  constructor(storage) {
    this.storage = storage;
    this.world = storage.loadWorld(); // { unlocked: plus haut étage accessible }
    this.time = 0;
    this.nextId = 1;
    this.players = new Map();
    this.parties = new Map(); // partyId -> Set(playerId)
    this.invites = new Map(); // playerId invité -> { from, expires }
    this.floors = new Map();
    for (const n of Object.keys(FLOORS).map(Number)) this.floors.set(n, this.createFloor(n));
  }

  // ------------------------------------------------------------------ étages
  createFloor(n) {
    const def = FLOORS[n];
    const map = generateFloorMap(n, def.seed);
    const floor = { n, def, map, monsters: new Map(), fx: [], telegraphs: [] };
    for (const sp of map.spawns) {
      const type = sp.strong ? def.monsters[1] : def.monsters[0];
      this.spawnMonster(floor, type, sp, false);
    }
    this.spawnMonster(floor, 'boss', { x: map.bossSpawn.x, y: map.bossSpawn.y }, true);
    return floor;
  }

  spawnMonster(floor, type, home, boss) {
    const base = boss ? BOSSES[floor.n] : MONSTERS[type];
    const m = {
      id: this.nextId++, type, boss, base, home: { x: home.x, y: home.y },
      x: home.x, y: home.y, hp: base.hp, maxHp: base.hp, facing: Math.PI / 2,
      target: null, atkTimer: 0, wanderT: rand(1, 4), wx: home.x, wy: home.y,
      dmgBy: new Map(), lastSkill: null, dead: false, respawnT: 0,
      slamT: 6, enraged: false,
    };
    floor.monsters.set(m.id, m);
    return m;
  }

  floorPlayers(n) {
    const out = [];
    for (const p of this.players.values()) if (p.floor === n) out.push(p);
    return out;
  }

  // ----------------------------------------------------------------- joueurs
  addPlayer(ws, account) {
    const d = account.data;
    const p = {
      id: this.nextId++, ws, name: account.name, key: account.key,
      floor: Math.min(d.floor || 1, this.world.unlocked, MAX_FLOOR),
      x: 0, y: 0, input: { dx: 0, dy: 0 }, facing: -Math.PI / 2,
      lvl: d.lvl || 1, xp: d.xp || 0, col: d.col ?? 50, potions: d.potions ?? 3,
      weapon: d.weapon || 0, armor: d.armor || 0,
      hp: 1, cds: {}, delay: 0, pending: [], lastHurt: -99, potionCd: 0,
      dead: false, deadT: 0, party: null, gateMsgT: 0, chatTimes: [],
      kills: d.kills || 0,
      race: RACES[d.race] ? d.race : DEFAULT_RACE,
    };
    p.hp = this.maxHp(p);
    this.players.set(p.id, p);
    this.placeInTown(p);
    this.send(p, { t: 'welcome', id: p.id, races: RACES, skills: SKILLS, weapons: WEAPONS, armors: ARMORS, potion: POTION, maxFloor: MAX_FLOOR });
    this.sendMap(p);
    this.sysTo(p, `Bienvenue dans l'Aetherline, ${p.name}. Tape /aide pour la liste des commandes.`);
    this.broadcastSys(`${p.name} s'est synchronisé à l'Aetherline.`, p.id);
    return p;
  }

  removePlayer(p) {
    this.leaveParty(p, true);
    this.invites.delete(p.id);
    this.players.delete(p.id);
    this.savePlayer(p);
    this.broadcastSys(`${p.name} s'est déconnecté.`);
  }

  savePlayer(p) {
    this.storage.savePlayerData(p.key, {
      floor: p.floor, lvl: p.lvl, xp: p.xp, col: p.col, potions: p.potions,
      weapon: p.weapon, armor: p.armor, kills: p.kills, race: p.race,
    });
  }

  saveAll() {
    for (const p of this.players.values()) this.savePlayer(p);
    this.storage.saveWorld(this.world);
    this.storage.flush();
  }

  placeInTown(p) {
    const f = this.floors.get(p.floor);
    p.x = f.map.townSpawn.x + rand(-40, 40);
    p.y = f.map.townSpawn.y + rand(-10, 20);
  }

  sendMap(p) {
    const f = this.floors.get(p.floor);
    this.send(p, {
      t: 'map', floor: f.n, name: f.def.name, town: f.def.town, theme: f.def.theme,
      w: f.map.w, h: f.map.h, tiles: f.map.tiles, townRect: f.map.town, arena: f.map.arena,
    });
  }

  changeFloor(p, n) {
    p.floor = n;
    p.pending = [];
    this.placeInTown(p);
    this.sendMap(p);
    const f = this.floors.get(n);
    this.sysTo(p, `Étage ${n} — ${f.def.name}. Vous arrivez à ${f.def.town}.`);
  }

  mods(p) { return RACES[p.race].mods; }
  maxHp(p) { return Math.round((100 + 20 * (p.lvl - 1) + ARMORS[p.armor].hp) * this.mods(p).hp); }
  atk(p) { return Math.round((10 + 3 * (p.lvl - 1) + WEAPONS[p.weapon].atk) * this.mods(p).atk); }
  def(p) { return Math.max(0, 2 + Math.floor((p.lvl - 1) * 0.8) + ARMORS[p.armor].def + this.mods(p).def); }
  speed(p) { return PLAYER_SPEED * this.mods(p).speed; }
  price(p, cost) { return Math.round(cost * this.mods(p).shop); }

  // ------------------------------------------------------- messages clients
  handle(p, msg) {
    switch (msg.t) {
      case 'input': {
        const dx = Math.sign(Number(msg.dx) || 0), dy = Math.sign(Number(msg.dy) || 0);
        p.input = { dx, dy };
        if (Number.isFinite(msg.a)) p.facing = msg.a;
        break;
      }
      case 'skill': {
        if (Number.isFinite(msg.a)) p.facing = msg.a;
        this.useSkill(p, String(msg.id));
        break;
      }
      case 'potion': this.usePotion(p); break;
      case 'buy': this.buy(p, String(msg.item)); break;
      case 'teleport': this.teleport(p, Number(msg.floor)); break;
      case 'chat': this.chat(p, String(msg.text || '').slice(0, 200)); break;
      default: break;
    }
  }

  useSkill(p, id) {
    const s = SKILLS[id];
    if (!s || p.dead || p.delay > 0) return;
    if (p.lvl < s.level) return this.sysTo(p, `${s.name} se débloque au niveau ${s.level}.`);
    if ((p.cds[id] || 0) > 0) return;
    const f = this.floors.get(p.floor);
    if (inRect(p, f.map.town)) return this.sysTo(p, 'Les combats sont impossibles en ville.');
    p.cds[id] = s.cd * this.mods(p).cd;
    p.delay = s.delay;
    const a = p.facing;
    if (s.dash) {
      // Élan : on avance en ligne droite et on frappe tout sur le passage.
      const hit = new Set();
      const steps = Math.ceil(s.dash / 8);
      for (let i = 0; i < steps; i++) {
        const before = { x: p.x, y: p.y };
        moveWithCollision(f.map, p, Math.cos(a) * 8, Math.sin(a) * 8, PLAYER_RADIUS);
        if (inRect(p, f.map.town)) { p.x = before.x; p.y = before.y; break; }
        for (const m of f.monsters.values())
          if (!m.dead && !hit.has(m) && dist(p, m) <= s.range + m.base.radius) hit.add(m);
      }
      f.fx.push({ k: 'skill', s: id, p: p.id, x: Math.round(p.x), y: Math.round(p.y), a });
      for (const m of hit) this.damageMonster(f, p, m, s);
      return;
    }
    for (let i = 0; i < s.hits; i++) p.pending.push({ t: i * 0.13, s, a });
  }

  resolveHit(f, p, s, a) {
    f.fx.push({ k: 'skill', s: s.id, p: p.id, x: Math.round(p.x), y: Math.round(p.y), a });
    for (const m of f.monsters.values()) {
      if (m.dead) continue;
      const d = dist(p, m);
      if (d > s.range + m.base.radius + PLAYER_RADIUS) continue;
      if (s.arc < 360) {
        const tol = Math.atan2(m.base.radius, Math.max(d, 1));
        if (angleDiff(Math.atan2(m.y - p.y, m.x - p.x), a) > (s.arc * Math.PI) / 360 + tol) continue;
      }
      this.damageMonster(f, p, m, s);
    }
  }

  damageMonster(f, p, m, s) {
    let dmg = Math.max(1, this.atk(p) * s.mult - m.base.def * 0.5) * rand(0.9, 1.1);
    const rm = this.mods(p);
    const crit = Math.random() < 0.12 + rm.crit;
    if (crit) dmg *= rm.critMul;
    // « Switch » : enchaîner un art d'épée juste après celui d'un autre joueur.
    let sw = false;
    if (s.id !== 'slash') {
      if (m.lastSkill && m.lastSkill.pid !== p.id && this.time - m.lastSkill.t < 2.5) {
        dmg *= 1.5; sw = true;
        f.fx.push({ k: 'switch', x: Math.round(m.x), y: Math.round(m.y - m.base.radius - 20) });
      }
      m.lastSkill = { pid: p.id, t: this.time };
    }
    dmg = Math.round(dmg);
    m.hp -= dmg;
    m.dmgBy.set(p.id, (m.dmgBy.get(p.id) || 0) + dmg);
    if (!m.target || !this.players.has(m.target)) m.target = p.id;
    f.fx.push({ k: 'dmg', x: Math.round(m.x), y: Math.round(m.y - m.base.radius), v: dmg, c: crit || sw ? 1 : 0 });
    if (m.hp <= 0) this.killMonster(f, m);
  }

  killMonster(f, m) {
    m.dead = true;
    m.hp = 0;
    m.respawnT = m.boss ? 180 : rand(12, 20);
    f.fx.push({ k: 'death', x: Math.round(m.x), y: Math.round(m.y), c: m.base.color, r: m.base.radius });
    const contributors = [...m.dmgBy.entries()].sort((a, b) => b[1] - a[1])
      .map(([id]) => this.players.get(id)).filter((p) => p && p.floor === f.n);
    m.dmgBy.clear();
    m.target = null;
    f.telegraphs = f.telegraphs.filter((t) => t.owner !== m.id);
    if (!contributors.length) return;

    if (m.boss) {
      // Raid : tous les participants reçoivent la récompense complète.
      for (const p of contributors) {
        p.potions = Math.min(MAX_POTIONS, p.potions + 3);
        p.kills++;
        this.reward(p, m.base.xp, m.base.col);
      }
      const names = contributors.map((p) => p.name).join(', ');
      this.broadcastSys(`⚔ ${m.base.name} est tombé ! Vainqueurs : ${names}.`);
      if (this.world.unlocked <= f.n && f.n < MAX_FLOOR) {
        this.world.unlocked = f.n + 1;
        this.storage.saveWorld(this.world);
        this.broadcastSys(`✦ La porte de l'étage ${f.n + 1} — ${FLOORS[f.n + 1].name} — est désormais ouverte à tous !`, null, 'big');
      } else if (f.n === MAX_FLOOR && !this.world.cleared) {
        this.world.cleared = true;
        this.world.unlocked = MAX_FLOOR + 1;
        this.storage.saveWorld(this.world);
        this.broadcastSys("✦ Le sommet de la tour a été conquis ! L'Aetherline est libérée... pour l'instant.", null, 'big');
      }
      return;
    }

    // Monstre normal : la récompense va au groupe du plus gros contributeur.
    const top = contributors[0];
    let group = [top];
    if (top.party && this.parties.has(top.party)) {
      group = [...this.parties.get(top.party)].map((id) => this.players.get(id))
        .filter((q) => q && q.floor === f.n && !q.dead && dist(q, m) < 700);
      if (!group.includes(top)) group.push(top);
    }
    const bonus = 1 + 0.15 * (group.length - 1);
    const xp = Math.ceil((m.base.xp * bonus) / group.length);
    const col = Math.ceil((m.base.col * rand(0.8, 1.2) * bonus) / group.length);
    top.kills++;
    for (const q of group) this.reward(q, xp, col);
    if (Math.random() < 0.08 && top.potions < MAX_POTIONS) {
      top.potions++;
      this.sysTo(top, 'Butin : Potion de soin.');
    }
  }

  reward(p, xp, col) {
    xp = Math.round(xp * this.mods(p).xp);
    col = Math.round(col * this.mods(p).col);
    p.xp += xp;
    p.col += col;
    const f = this.floors.get(p.floor);
    f.fx.push({ k: 'gain', p: p.id, x: Math.round(p.x), y: Math.round(p.y - 30), v: `+${xp} XP  +${col} Col` });
    while (p.xp >= xpToNext(p.lvl)) {
      p.xp -= xpToNext(p.lvl);
      p.lvl++;
      p.hp = this.maxHp(p);
      f.fx.push({ k: 'lvl', p: p.id, x: Math.round(p.x), y: Math.round(p.y) });
      this.sysTo(p, `Niveau ${p.lvl} atteint !`);
      for (const s of Object.values(SKILLS))
        if (s.level === p.lvl) this.sysTo(p, `Nouvel art d'épée : ${s.name} [touche ${s.key}].`);
    }
  }

  damagePlayer(f, p, raw, src) {
    if (p.dead || inRect(p, f.map.town)) return;
    const dmg = Math.max(1, Math.round((raw - this.def(p) * 0.5) * rand(0.9, 1.1)));
    p.hp -= dmg;
    p.lastHurt = this.time;
    f.fx.push({ k: 'pdmg', x: Math.round(p.x), y: Math.round(p.y - 20), v: dmg });
    if (p.hp <= 0) {
      p.hp = 0;
      p.dead = true;
      p.deadT = 6;
      p.pending = [];
      const lostXp = Math.floor(p.xp * 0.1);
      const lostCol = Math.floor(p.col * 0.05);
      p.xp -= lostXp;
      p.col -= lostCol;
      f.fx.push({ k: 'shatter', x: Math.round(p.x), y: Math.round(p.y) });
      this.sysTo(p, `Vous avez été vaincu par ${src}. (-${lostXp} XP, -${lostCol} Col) Retour en ville dans quelques secondes...`);
      this.broadcastFloor(f.n, `${p.name} a été vaincu par ${src}.`, p.id);
    }
  }

  usePotion(p) {
    if (p.dead || p.potionCd > 0) return;
    if (p.potions <= 0) return this.sysTo(p, 'Plus de potions ! Achète-en chez le marchand en ville.');
    const max = this.maxHp(p);
    if (p.hp >= max) return;
    p.potions--;
    p.potionCd = 1;
    const heal = Math.round(max * POTION.heal * this.mods(p).potion);
    p.hp = Math.min(max, p.hp + heal);
    this.floors.get(p.floor).fx.push({ k: 'heal', x: Math.round(p.x), y: Math.round(p.y - 20), v: heal });
  }

  buy(p, item) {
    const f = this.floors.get(p.floor);
    if (!inRect(p, f.map.town)) return this.sysTo(p, 'Le marchand ne vend qu\'en ville.');
    if (item === 'potion') {
      if (p.potions >= MAX_POTIONS) return this.sysTo(p, `Maximum ${MAX_POTIONS} potions.`);
      if (p.col < POTION.cost) return this.sysTo(p, 'Pas assez de Col.');
      p.col -= POTION.cost; p.potions++;
      return this.sysTo(p, `Achat : ${POTION.name}.`);
    }
    const list = item === 'weapon' ? WEAPONS : item === 'armor' ? ARMORS : null;
    if (!list) return;
    const cur = item === 'weapon' ? p.weapon : p.armor;
    const next = list[cur + 1];
    if (!next) return this.sysTo(p, 'Tu possèdes déjà le meilleur équipement.');
    const cost = this.price(p, next.cost);
    if (p.col < cost) return this.sysTo(p, `Il te faut ${cost} Col.`);
    p.col -= cost;
    if (item === 'weapon') p.weapon++;
    else { p.armor++; p.hp = Math.min(this.maxHp(p), p.hp + next.hp - ARMORS[cur].hp); }
    this.sysTo(p, `Équipé : ${next.name} !`);
  }

  teleport(p, n) {
    const f = this.floors.get(p.floor);
    if (p.dead || !inRect(p, f.map.town)) return this.sysTo(p, 'Le cristal de téléportation se trouve en ville.');
    if (!FLOORS[n] || n > Math.min(this.world.unlocked, MAX_FLOOR)) return this.sysTo(p, 'Cet étage n\'est pas encore ouvert.');
    if (n === p.floor) return;
    this.changeFloor(p, n);
  }

  // --------------------------------------------------------------- groupes
  leaveParty(p, silent) {
    if (!p.party) return;
    const pid = p.party;
    const set = this.parties.get(pid);
    p.party = null;
    if (!set) return;
    set.delete(p.id);
    for (const id of set) { const q = this.players.get(id); if (q) this.sysTo(q, `${p.name} a quitté le groupe.`); }
    if (set.size <= 1) {
      for (const id of set) { const q = this.players.get(id); if (q) { q.party = null; this.sysTo(q, 'Le groupe est dissous.'); } }
      this.parties.delete(pid);
    }
    if (!silent) this.sysTo(p, 'Tu as quitté le groupe.');
  }

  findPlayer(name) {
    const low = name.toLowerCase();
    for (const p of this.players.values()) if (p.name.toLowerCase() === low) return p;
    return null;
  }

  // ------------------------------------------------------------------ chat
  chat(p, text) {
    text = text.replace(/[\u0000-\u001f]/g, '').trim();
    if (!text) return;
    p.chatTimes = p.chatTimes.filter((t) => this.time - t < 5);
    if (p.chatTimes.length >= 5) return this.sysTo(p, 'Doucement ! (anti-spam)');
    p.chatTimes.push(this.time);

    if (!text.startsWith('/')) {
      for (const q of this.floorPlayers(p.floor)) this.send(q, { t: 'chat', ch: 'say', from: p.name, text });
      return;
    }
    const [cmd, ...rest] = text.split(' ');
    const arg = rest.join(' ').trim();
    switch (cmd.toLowerCase()) {
      case '/aide': case '/help':
        this.sysTo(p, 'Commandes : /monde <msg> · /w <nom> <msg> · /g <msg> (groupe) · /inviter <nom> · /accepter · /quitter · /qui · /stats');
        break;
      case '/monde': case '/m':
        if (arg) for (const q of this.players.values()) this.send(q, { t: 'chat', ch: 'world', from: p.name, text: arg });
        break;
      case '/w': case '/mp': {
        const [to, ...m] = rest;
        const q = to && this.findPlayer(to);
        if (!q) return this.sysTo(p, 'Joueur introuvable.');
        const body = m.join(' ');
        if (!body) return;
        this.send(q, { t: 'chat', ch: 'whisper', from: p.name, text: body });
        this.send(p, { t: 'chat', ch: 'whisper', from: `→ ${q.name}`, text: body });
        break;
      }
      case '/g': {
        if (!p.party) return this.sysTo(p, 'Tu n\'es dans aucun groupe.');
        for (const id of this.parties.get(p.party) || []) {
          const q = this.players.get(id); if (q) this.send(q, { t: 'chat', ch: 'party', from: p.name, text: arg });
        }
        break;
      }
      case '/inviter': case '/invite': {
        const q = this.findPlayer(arg);
        if (!q || q === p) return this.sysTo(p, 'Joueur introuvable.');
        if (q.party) return this.sysTo(p, `${q.name} est déjà dans un groupe.`);
        if (p.party && this.parties.get(p.party).size >= MAX_PARTY) return this.sysTo(p, 'Groupe complet.');
        this.invites.set(q.id, { from: p.id, expires: this.time + 60 });
        this.sysTo(q, `${p.name} t'invite dans son groupe. Tape /accepter pour rejoindre.`);
        this.sysTo(p, `Invitation envoyée à ${q.name}.`);
        break;
      }
      case '/accepter': case '/accept': {
        const inv = this.invites.get(p.id);
        this.invites.delete(p.id);
        const host = inv && this.players.get(inv.from);
        if (!inv || inv.expires < this.time || !host) return this.sysTo(p, 'Aucune invitation valide.');
        if (p.party) this.leaveParty(p, true);
        if (!host.party) {
          host.party = `g${this.nextId++}`;
          this.parties.set(host.party, new Set([host.id]));
        }
        const set = this.parties.get(host.party);
        if (set.size >= MAX_PARTY) return this.sysTo(p, 'Groupe complet.');
        set.add(p.id);
        p.party = host.party;
        for (const id of set) { const q = this.players.get(id); if (q) this.sysTo(q, `${p.name} a rejoint le groupe.`); }
        break;
      }
      case '/quitter': case '/leave': this.leaveParty(p); break;
      case '/qui': case '/who': {
        const list = [...this.players.values()].map((q) => `${q.name} (${RACES[q.race].name} Niv.${q.lvl}, ét.${q.floor})`).join(', ');
        this.sysTo(p, `En ligne (${this.players.size}) : ${list}`);
        break;
      }
      case '/stats':
        this.sysTo(p, `${RACES[p.race].name} · Niv.${p.lvl} · ATK ${this.atk(p)} · DEF ${this.def(p)} · PV max ${this.maxHp(p)} · Monstres vaincus : ${p.kills}`);
        break;
      default: this.sysTo(p, 'Commande inconnue. /aide');
    }
  }

  // ------------------------------------------------------------- réseau
  send(p, obj) { if (p.ws.readyState === 1) p.ws.send(JSON.stringify(obj)); }
  sysTo(p, text, style) { this.send(p, { t: 'chat', ch: 'sys', text, style }); }
  broadcastSys(text, exceptId, style) {
    for (const p of this.players.values()) if (p.id !== exceptId) this.sysTo(p, text, style);
  }
  broadcastFloor(n, text, exceptId) {
    for (const p of this.floorPlayers(n)) if (p.id !== exceptId) this.sysTo(p, text);
  }

  // ------------------------------------------------------------ boucle
  tick() {
    const dt = TICK;
    this.time += dt;
    for (const [id, inv] of this.invites) if (inv.expires < this.time) this.invites.delete(id);
    for (const p of this.players.values()) this.updatePlayer(p, dt);
    for (const f of this.floors.values()) {
      for (const m of f.monsters.values()) this.updateMonster(f, m, dt);
      this.updateTelegraphs(f, dt);
    }
    this.broadcastState();
  }

  updatePlayer(p, dt) {
    const f = this.floors.get(p.floor);
    for (const k in p.cds) if (p.cds[k] > 0) p.cds[k] = Math.max(0, p.cds[k] - dt);
    p.potionCd = Math.max(0, p.potionCd - dt);
    p.gateMsgT = Math.max(0, p.gateMsgT - dt);

    if (p.dead) {
      p.deadT -= dt;
      if (p.deadT <= 0) {
        p.dead = false;
        p.hp = this.maxHp(p);
        this.placeInTown(p);
      }
      return;
    }

    // Coups en attente (arts d'épée à plusieurs frappes)
    for (const h of p.pending) h.t -= dt;
    while (p.pending.length && p.pending[0].t <= 0) {
      const h = p.pending.shift();
      this.resolveHit(f, p, h.s, h.a);
    }

    if (p.delay > 0) p.delay = Math.max(0, p.delay - dt);
    else if (p.input.dx || p.input.dy) {
      const len = Math.hypot(p.input.dx, p.input.dy);
      moveWithCollision(f.map, p, (p.input.dx / len) * this.speed(p) * dt, (p.input.dy / len) * this.speed(p) * dt, PLAYER_RADIUS);
    }

    const max = this.maxHp(p);
    const inTown = inRect(p, f.map.town);
    if (inTown) p.hp = Math.min(max, p.hp + max * 0.15 * dt);
    else if (this.time - p.lastHurt > 6) p.hp = Math.min(max, p.hp + max * 0.025 * this.mods(p).regen * dt);

    if (tileAt(f.map, p.x, p.y) === 'G') {
      if (this.world.unlocked > f.n && f.n < MAX_FLOOR) this.changeFloor(p, f.n + 1);
      else if (p.gateMsgT <= 0) {
        p.gateMsgT = 4;
        this.sysTo(p, f.n >= MAX_FLOOR
          ? 'Au-delà de ce portail... rien encore. Les prochains étages restent à bâtir !'
          : `La porte est scellée. Terrassez ${BOSSES[f.n].name} pour l'ouvrir.`);
      }
    }
  }

  updateMonster(f, m, dt) {
    if (m.dead) {
      m.respawnT -= dt;
      if (m.respawnT <= 0) {
        Object.assign(m, { dead: false, hp: m.maxHp, x: m.home.x, y: m.home.y, target: null, enraged: false, slamT: 6, lastSkill: null });
      }
      return;
    }
    const b = m.base;
    const speedMul = m.enraged ? 1.35 : 1;
    m.atkTimer = Math.max(0, m.atkTimer - dt);
    const arena = f.map.arena;
    const town = f.map.town;
    const validTarget = (p) => p && p.floor === f.n && !p.dead && !inRect(p, town) && (!m.boss || inRect(p, arena));

    let target = this.players.get(m.target);
    if (!validTarget(target) || dist(m.home, target) > 520) { target = null; m.target = null; }
    if (!target && (b.aggressive || m.boss)) {
      let best = null, bd = m.boss ? 1e9 : 170;
      for (const p of this.floorPlayers(f.n)) {
        if (!validTarget(p)) continue;
        const d = dist(p, m);
        if (d < bd) { bd = d; best = p; }
      }
      if (best) { target = best; m.target = best.id; }
    }

    const step = (tx, ty, sp) => {
      const dx = tx - m.x, dy = ty - m.y, d = Math.hypot(dx, dy);
      if (d < 2) return;
      m.facing = Math.atan2(dy, dx);
      const mv = Math.min(d, sp * dt);
      const nx = m.x + (dx / d) * mv, ny = m.y + (dy / d) * mv;
      if (inRect({ x: nx, y: ny }, town)) return;
      moveWithCollision(f.map, m, nx - m.x, ny - m.y, Math.min(b.radius, 13));
    };

    if (target) {
      const d = dist(m, target);
      if (d > b.range + 12) step(target.x, target.y, b.speed * speedMul);
      else {
        m.facing = Math.atan2(target.y - m.y, target.x - m.x);
        if (m.atkTimer <= 0) {
          m.atkTimer = b.atkCd / speedMul;
          f.fx.push({ k: 'mswing', x: Math.round(m.x), y: Math.round(m.y), a: m.facing, r: b.radius + b.range * 0.6 });
          this.damagePlayer(f, target, b.atk, b.name);
        }
      }
      if (m.boss) this.bossAbilities(f, m, dt);
    } else {
      // Pas de cible : retour au point d'origine (soin complet) ou flânerie.
      const dh = dist(m, m.home);
      if (dh > 140) {
        step(m.home.x, m.home.y, b.speed * 1.4);
        m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.2 * dt);
        m.lastSkill = null; m.dmgBy.clear();
      } else {
        if (m.boss && m.hp < m.maxHp) { m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.1 * dt); m.dmgBy.clear(); m.enraged = false; }
        m.wanderT -= dt;
        if (m.wanderT <= 0) {
          m.wanderT = rand(2, 5);
          m.wx = m.home.x + rand(-80, 80); m.wy = m.home.y + rand(-80, 80);
        }
        if (!m.boss) step(m.wx, m.wy, b.speed * 0.35);
      }
    }
  }

  bossAbilities(f, m, dt) {
    if (!m.enraged && m.hp < m.maxHp * 0.35) {
      m.enraged = true;
      this.broadcastFloor(f.n, `${m.base.name} entre dans une rage folle !`);
      f.fx.push({ k: 'enrage', x: Math.round(m.x), y: Math.round(m.y) });
    }
    m.slamT -= dt;
    if (m.slamT <= 0) {
      m.slamT = m.enraged ? 4.5 : 7;
      // Onde de choc télégraphiée : un cercle rouge prévient 1,2 s avant l'impact.
      f.telegraphs.push({ owner: m.id, x: m.x, y: m.y, r: 130, t: 1.2, dur: 1.2, atk: m.base.atk * 1.9, src: m.base.name });
      if (m.enraged) {
        // En rage : des zones supplémentaires sous les pieds des joueurs.
        for (const p of this.floorPlayers(f.n))
          if (!p.dead && inRect(p, f.map.arena))
            f.telegraphs.push({ owner: m.id, x: p.x, y: p.y, r: 60, t: 1.4, dur: 1.4, atk: m.base.atk * 1.4, src: m.base.name });
      }
    }
  }

  updateTelegraphs(f, dt) {
    if (!f.telegraphs.length) return;
    const keep = [];
    for (const t of f.telegraphs) {
      t.t -= dt;
      if (t.t > 0) { keep.push(t); continue; }
      f.fx.push({ k: 'boom', x: Math.round(t.x), y: Math.round(t.y), r: t.r });
      for (const p of this.floorPlayers(f.n)) if (dist(p, t) <= t.r + PLAYER_RADIUS) this.damagePlayer(f, p, t.atk, t.src);
    }
    f.telegraphs = keep;
  }

  broadcastState() {
    for (const f of this.floors.values()) {
      const players = this.floorPlayers(f.n);
      if (!players.length) { f.fx = []; continue; }
      const shared = JSON.stringify({
        p: players.map((p) => ({
          i: p.id, n: p.name, x: Math.round(p.x), y: Math.round(p.y), h: Math.ceil(p.hp), H: this.maxHp(p),
          l: p.lvl, a: +p.facing.toFixed(2), d: p.dead ? 1 : 0, g: p.party || 0, w: p.weapon, r: p.race,
        })),
        m: [...f.monsters.values()].filter((m) => !m.dead).map((m) => ({
          i: m.id, n: m.base.name, x: Math.round(m.x), y: Math.round(m.y), h: Math.ceil(m.hp), H: m.maxHp,
          r: m.base.radius, c: m.base.color, s: m.base.shape, b: m.boss ? 1 : 0, a: +m.facing.toFixed(2),
          e: m.enraged ? 1 : 0, t: m.target ? 1 : 0,
        })),
        tg: f.telegraphs.map((t) => ({ x: Math.round(t.x), y: Math.round(t.y), r: t.r, k: +(1 - t.t / t.dur).toFixed(2) })),
        fx: f.fx,
      });
      f.fx = [];
      for (const p of players) {
        const partyNames = p.party
          ? [...(this.parties.get(p.party) || [])].map((id) => this.players.get(id)).filter(Boolean)
            .map((q) => ({ n: q.name, h: Math.ceil(q.hp), H: this.maxHp(q), l: q.lvl, f: q.floor }))
          : [];
        const me = {
          id: p.id, hp: Math.ceil(p.hp), maxHp: this.maxHp(p), lvl: p.lvl, xp: p.xp, xpNext: xpToNext(p.lvl),
          col: p.col, potions: p.potions, atk: this.atk(p), def: this.def(p), weapon: p.weapon, armor: p.armor,
          cds: p.cds, delay: +p.delay.toFixed(2), floor: p.floor, inTown: inRect(p, f.map.town),
          dead: p.dead, deadT: +p.deadT.toFixed(1), party: partyNames, unlocked: Math.min(this.world.unlocked, MAX_FLOOR),
          x: Math.round(p.x), y: Math.round(p.y), online: this.players.size,
          race: p.race, speed: this.speed(p), cdMul: this.mods(p).cd, shopMul: this.mods(p).shop,
        };
        if (p.ws.readyState === 1) p.ws.send(`{"t":"s","w":${shared},"me":${JSON.stringify(me)}}`);
      }
    }
  }
}

module.exports = { Game, TICK };
