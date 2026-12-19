// Client Aetherline : rendu Canvas 2D, entrées clavier/souris, interpolation réseau.
(() => {
  'use strict';

  const TILE = 32;
  const BLOCKING = new Set(['T', '~', 'R', '#', 'C', 'M']);
  const RADIUS = 12;
  const INTERP_DELAY = 100; // ms

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $ = (id) => document.getElementById(id);

  let ws = null;
  let myId = null;
  let defs = null;           // skills, weapons, armors, potion
  let map = null;            // carte de l'étage actuel
  let mapCanvas = null;      // carte pré-rendue
  let miniCanvas = null;     // mini-carte pré-rendue
  let me = null;             // état privé envoyé par le serveur
  let self = null;           // position prédite localement
  let snaps = [];            // historique d'états pour l'interpolation
  let telegraphs = [];
  const effects = [];
  const keys = new Set();
  const mouse = { x: 0, y: 0, down: false };
  let aim = 0;
  let lastInput = { dx: 0, dy: 0, a: 0 };
  let lastInputSent = 0;
  let cam = { x: 0, y: 0 };
  let banner = null;         // grand texte au centre (changement d'étage…)
  let lastSlash = 0;
  let races = {};            // races jouables (chargées depuis le serveur)
  let selectedRace = 'humain';

  // ----------------------------------------------------------------- réseau
  $('login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    $('login-error').textContent = 'Synchronisation...';
    connect($('name').value.trim(), $('password').value, selectedRace);
  });

  function connect(name, password, race) {
    if (ws) ws.close();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);
    ws.onopen = () => send({ t: 'login', name, password, race });
    ws.onmessage = (ev) => onMessage(JSON.parse(ev.data));
    ws.onclose = () => {
      if (myId) {
        addChat({ ch: 'sys', text: 'Connexion perdue. Recharge la page pour te reconnecter.', style: 'big' });
        myId = null;
      } else $('login-error').textContent = 'Serveur injoignable.';
    };
  }

  function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

  function onMessage(msg) {
    switch (msg.t) {
      case 'loginError': $('login-error').textContent = msg.error; break;
      case 'welcome':
        myId = msg.id; defs = msg; races = msg.races;
        $('login').classList.add('hidden');
        $('chat').classList.remove('hidden');
        break;
      case 'map':
        map = msg; self = null; snaps = []; telegraphs = [];
        effects.length = 0;
        buildMapCanvas();
        banner = { title: `ÉTAGE ${msg.floor}`, sub: `${msg.name} — ${msg.town}`, t: 3.5 };
        closePanels();
        break;
      case 's': onSnapshot(msg); break;
      case 'chat': addChat(msg); break;
      default: break;
    }
  }

  function onSnapshot(msg) {
    me = msg.me;
    const now = performance.now();
    const players = new Map(msg.w.p.map((p) => [p.i, p]));
    const monsters = new Map(msg.w.m.map((m) => [m.i, m]));
    snaps.push({ time: now, players, monsters });
    while (snaps.length > 20) snaps.shift();
    telegraphs = msg.w.tg;
    for (const fx of msg.w.fx) spawnEffect(fx);

    // Réconciliation de la position prédite avec celle du serveur.
    if (!self || me.dead) self = { x: me.x, y: me.y };
    else {
      const ex = me.x - self.x, ey = me.y - self.y;
      if (Math.hypot(ex, ey) > 72) { self.x = me.x; self.y = me.y; }
      else {
        const moving = lastInput.dx || lastInput.dy;
        const k = moving ? 0.06 : 0.3;
        self.x += ex * k; self.y += ey * k;
      }
    }
    if (!$('shop').classList.contains('hidden')) renderShop();
  }

  // ----------------------------------------------------------------- entrées
  const chatInput = $('chat-input');
  const typing = () => document.activeElement === chatInput;

  window.addEventListener('keydown', (e) => {
    if (!myId) return;
    if (e.code === 'Enter') {
      if (typing()) {
        const text = chatInput.value.trim();
        if (text) send({ t: 'chat', text });
        chatInput.value = '';
        chatInput.blur();
      } else chatInput.focus();
      e.preventDefault();
      return;
    }
    if (e.code === 'Escape') { chatInput.blur(); closePanels(); return; }
    if (typing()) return;
    keys.add(e.code);
    if (e.repeat) return;
    const skillKeys = { Digit1: 's1', Digit2: 's2', Digit3: 's3', Digit4: 's4', Digit5: 's5', Numpad1: 's1', Numpad2: 's2', Numpad3: 's3', Numpad4: 's4', Numpad5: 's5' };
    if (skillKeys[e.code]) useSkill(skillKeys[e.code]);
    else if (e.code === 'Space') { useSkill('slash'); e.preventDefault(); }
    else if (e.code === 'KeyE') send({ t: 'potion' });
    else if (e.code === 'KeyB') togglePanel('shop');
    else if (e.code === 'KeyT') togglePanel('tele');
    else if (e.code === 'KeyH') togglePanel('help');
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
  canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
  canvas.addEventListener('mousedown', (e) => { if (e.button === 0) { mouse.down = true; chatInput.blur(); } });
  window.addEventListener('mouseup', () => { mouse.down = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', () => $(el.dataset.close).classList.add('hidden')));

  function useSkill(id) {
    if (!me || me.dead) return;
    if (id === 'slash') {
      const now = performance.now();
      if (now - lastSlash < 450) return;
      lastSlash = now;
    }
    send({ t: 'skill', id, a: +aim.toFixed(3) });
  }

  function readMovement() {
    let dx = 0, dy = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) dy -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) dy += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) dx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) dx += 1;
    return { dx, dy };
  }

  // ------------------------------------------------------------ panneaux
  function closePanels() { ['shop', 'tele', 'help'].forEach((id) => $(id).classList.add('hidden')); }
  function togglePanel(id) {
    const el = $(id);
    const show = el.classList.contains('hidden');
    closePanels();
    if (!show) return;
    if ((id === 'shop' || id === 'tele') && !(me && me.inTown)) {
      addChat({ ch: 'sys', text: id === 'shop' ? 'Le marchand se trouve en ville.' : 'Le cristal de téléportation se trouve en ville.' });
      return;
    }
    if (id === 'shop') renderShop();
    if (id === 'tele') renderTele();
    el.classList.remove('hidden');
  }

  function renderShop() {
    if (!me || !defs) return;
    $('shop-col').textContent = `Ta bourse : ${me.col} Col · Potions : ${me.potions}/20`;
    const rows = [];
    rows.push(item('potion', `${defs.potion.name}`, `Rend ${Math.round(defs.potion.heal * 100)} % des PV`, defs.potion.cost));
    const w = defs.weapons[me.weapon + 1];
    rows.push(w ? item('weapon', w.name, `ATK +${w.atk} (actuelle : ${defs.weapons[me.weapon].name})`, Math.round(w.cost * me.shopMul))
      : item(null, defs.weapons[me.weapon].name, 'Arme ultime équipée', null));
    const a = defs.armors[me.armor + 1];
    rows.push(a ? item('armor', a.name, `DEF +${a.def}, PV +${a.hp} (actuelle : ${defs.armors[me.armor].name})`, Math.round(a.cost * me.shopMul))
      : item(null, defs.armors[me.armor].name, 'Armure ultime équipée', null));
    const box = $('shop-items');
    box.replaceChildren(...rows);
  }
  function item(id, name, desc, cost) {
    const row = document.createElement('div'); row.className = 'item';
    const info = document.createElement('div');
    const b = document.createElement('b'); b.textContent = name;
    const s = document.createElement('small'); s.textContent = desc;
    info.append(b, s);
    const btn = document.createElement('button');
    if (id) {
      btn.textContent = `${cost} Col`;
      btn.disabled = me.col < cost;
      btn.onclick = () => send({ t: 'buy', item: id });
    } else { btn.textContent = '✓'; btn.disabled = true; }
    row.append(info, btn);
    return row;
  }

  function renderTele() {
    const box = $('tele-floors');
    const names = ['', "Plaines d'Émeraude", 'Forêt Murmurante', "Dunes d'Ossuaire", 'Marais Brumeux', 'Jardins de Cristal'];
    const btns = [];
    for (let n = 1; n <= defs.maxFloor; n++) {
      const b = document.createElement('button');
      const open = n <= me.unlocked;
      b.textContent = `Étage ${n} — ${open ? names[n] || '' : '??? (scellé)'}${n === me.floor ? '  (ici)' : ''}`;
      b.disabled = !open || n === me.floor;
      b.onclick = () => { send({ t: 'teleport', floor: n }); closePanels(); };
      btns.push(b);
    }
    box.replaceChildren(...btns);
  }


  // ------------------------------------------------ choix de la race
  fetch('/api/races').then((r) => r.json()).then((data) => { races = data; renderRacePicker(); }).catch(() => {});

  function renderRacePicker() {
    const box = $('race-picker');
    const cards = Object.entries(races).map(([id, r]) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'race-card' + (id === selectedRace ? ' selected' : '');
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 64;
      const g = cv.getContext('2d');
      g.scale(2, 2);
      drawAvatar(g, 16, 18, r.look, 0.6, r.look.accent, '#e3e8ef', 0);
      const name = document.createElement('b'); name.textContent = r.name;
      const title = document.createElement('small'); title.textContent = r.title;
      card.append(cv, name, title);
      card.onclick = () => { selectedRace = id; renderRacePicker(); };
      return card;
    });
    box.replaceChildren(...cards);
    const r = races[selectedRace];
    const info = $('race-info');
    const h = document.createElement('div'); h.className = 'race-desc'; h.textContent = r.desc;
    const ul = document.createElement('ul');
    for (const perk of r.perks) { const li = document.createElement('li'); li.textContent = perk; ul.append(li); }
    info.replaceChildren(h, ul);
  }

  // ---------------------------------------------------------------- chat
  function addChat(msg) {
    const log = $('chat-log');
    const line = document.createElement('div');
    line.className = msg.style === 'big' ? 'sys big' : msg.ch;
    const prefix = { world: '[Monde] ', whisper: '[MP] ', party: '[Groupe] ' }[msg.ch] || '';
    if (msg.from) {
      const b = document.createElement('b');
      b.textContent = `${prefix}${msg.from} : `;
      line.append(b, document.createTextNode(msg.text));
    } else line.textContent = msg.text;
    log.append(line);
    while (log.children.length > 120) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
    if (msg.style === 'big') banner = { title: '✦', sub: msg.text, t: 5 };
  }

  // ---------------------------------------------------------- carte
  function tileAt(px, py) {
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    if (!map || tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return '#';
    return map.tiles[ty][tx];
  }
  function blocked(x, y, r) {
    return BLOCKING.has(tileAt(x - r, y - r)) || BLOCKING.has(tileAt(x + r, y - r)) ||
      BLOCKING.has(tileAt(x - r, y + r)) || BLOCKING.has(tileAt(x + r, y + r));
  }

  function hash(x, y) { let h = (x * 374761393 + y * 668265263) ^ 0x5bd1e995; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

  function buildMapCanvas() {
    const th = map.theme;
    mapCanvas = document.createElement('canvas');
    mapCanvas.width = map.w * TILE; mapCanvas.height = map.h * TILE;
    const g = mapCanvas.getContext('2d');
    miniCanvas = document.createElement('canvas');
    miniCanvas.width = map.w * 2; miniCanvas.height = map.h * 2;
    const mg = miniCanvas.getContext('2d');
    const miniColor = { '.': th.grass, '*': th.grass, ',': th.path, '_': th.town, '=': th.arena, 'T': th.tree, '~': th.water, 'R': th.rock, '#': th.wall, 'G': '#9ff', 'C': '#7ff', 'M': th.town };

    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const c = map.tiles[y][x];
      const px = x * TILE, py = y * TILE, h = hash(x, y);
      mg.fillStyle = miniColor[c] || th.grass; mg.fillRect(x * 2, y * 2, 2, 2);
      // sol de base
      const ground = c === ',' ? th.path : c === '_' || c === 'C' || c === 'M' ? th.town : c === '=' || c === 'G' ? th.arena : (h < 0.5 ? th.grass : th.grass2);
      g.fillStyle = ground; g.fillRect(px, py, TILE, TILE);
      if (c === '.' && h > 0.85) { g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(px + h * 20, py + 8, 3, 6); }
      if (c === '_' || c === '=') { g.strokeStyle = 'rgba(0,0,0,0.12)'; g.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1); }
      if (c === '*') {
        const cols = ['#ffd84a', '#ff7aa8', '#ffffff', '#9fd4ff'];
        for (let i = 0; i < 3; i++) { g.fillStyle = cols[Math.floor(hash(x + i, y) * 4)]; g.beginPath(); g.arc(px + 6 + hash(x, y + i) * 20, py + 6 + hash(y, x + i) * 20, 2.5, 0, 7); g.fill(); }
      }
      if (c === '~') {
        g.fillStyle = th.water; g.fillRect(px, py, TILE, TILE);
        g.strokeStyle = 'rgba(255,255,255,0.25)'; g.beginPath(); g.moveTo(px + 6, py + 12 + h * 8); g.quadraticCurveTo(px + 12, py + 8 + h * 8, px + 20, py + 12 + h * 8); g.stroke();
      }
      if (c === '#') {
        g.fillStyle = th.wall; g.fillRect(px, py, TILE, TILE);
        g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(px, py, TILE, 5);
        g.strokeStyle = 'rgba(0,0,0,0.3)'; g.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
      }
      if (c === 'R') {
        g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(px + 17, py + 24, 12, 5, 0, 0, 7); g.fill();
        g.fillStyle = th.rock; g.beginPath(); g.moveTo(px + 5, py + 24); g.lineTo(px + 10, py + 8); g.lineTo(px + 22, py + 6); g.lineTo(px + 28, py + 22); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.moveTo(px + 10, py + 9); g.lineTo(px + 21, py + 7); g.lineTo(px + 16, py + 15); g.fill();
      }
    }
    // Arbres dessinés dans un second temps pour qu'ils débordent joliment.
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      if (map.tiles[y][x] !== 'T') continue;
      const px = x * TILE + 16, py = y * TILE + 16, h = hash(x, y);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(px + 3, py + 10, 15, 7, 0, 0, 7); g.fill();
      g.fillStyle = shade(th.tree, -20); g.beginPath(); g.arc(px, py, 17 + h * 3, 0, 7); g.fill();
      g.fillStyle = th.tree; g.beginPath(); g.arc(px - 3, py - 4, 13 + h * 3, 0, 7); g.fill();
      g.fillStyle = shade(th.tree, 25); g.beginPath(); g.arc(px - 6, py - 8, 6, 0, 7); g.fill();
    }
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const c = (v) => Math.max(0, Math.min(255, v + amt));
    return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
  }

  // ------------------------------------------------------------ effets
  function spawnEffect(fx) {
    const sk = defs && defs.skills[fx.s];
    switch (fx.k) {
      case 'skill': effects.push({ ...fx, life: 0.28, max: 0.28, color: sk ? sk.color : '#fff', arc: sk ? sk.arc : 90, range: sk ? sk.range : 50, dash: sk && sk.dash }); break;
      case 'dmg': effects.push({ k: 'text', x: fx.x, y: fx.y, text: String(fx.v), color: fx.c ? '#ffd23f' : '#ffffff', size: fx.c ? 22 : 16, life: 0.9, max: 0.9, vx: (Math.random() - 0.5) * 30 }); break;
      case 'pdmg': effects.push({ k: 'text', x: fx.x, y: fx.y, text: `-${fx.v}`, color: '#ff5a5a', size: 17, life: 0.9, max: 0.9, vx: 0 }); break;
      case 'heal': effects.push({ k: 'text', x: fx.x, y: fx.y, text: `+${fx.v}`, color: '#6dff8a', size: 17, life: 1, max: 1, vx: 0 }); break;
      case 'gain': if (fx.p === myId) effects.push({ k: 'text', x: fx.x, y: fx.y, text: fx.v, color: '#ffd76a', size: 13, life: 1.4, max: 1.4, vx: 0 }); break;
      case 'switch': effects.push({ k: 'text', x: fx.x, y: fx.y, text: 'SWITCH !', color: '#4cf0ff', size: 26, life: 1.1, max: 1.1, vx: 0, glow: true }); break;
      case 'lvl':
        effects.push({ k: 'ring', x: fx.x, y: fx.y, color: '#ffd23f', life: 1.2, max: 1.2, r: 70 });
        effects.push({ k: 'text', x: fx.x, y: fx.y - 40, text: 'NIVEAU SUPÉRIEUR', color: '#ffd23f', size: 18, life: 1.8, max: 1.8, vx: 0, glow: true });
        break;
      case 'death': case 'shatter':
        // Le corps se brise en fragments polygonaux lumineux.
        for (let i = 0; i < (fx.k === 'shatter' ? 30 : 18); i++) {
          const a = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 140;
          effects.push({ k: 'shard', x: fx.x, y: fx.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 12, size: 3 + Math.random() * 6, color: fx.k === 'shatter' ? '#8fe6ff' : fx.c, life: 0.9 + Math.random() * 0.5, max: 1.4 });
        }
        break;
      case 'mswing': effects.push({ k: 'mswing', x: fx.x, y: fx.y, a: fx.a, r: fx.r, life: 0.2, max: 0.2 }); break;
      case 'boom': effects.push({ k: 'ring', x: fx.x, y: fx.y, color: '#ff4040', life: 0.45, max: 0.45, r: fx.r }); break;
      case 'enrage': effects.push({ k: 'flash', life: 0.5, max: 0.5 }); break;
      default: break;
    }
  }

  // ---------------------------------------------------- interpolation
  function interpolated() {
    const renderTime = performance.now() - INTERP_DELAY;
    if (!snaps.length) return { players: [], monsters: [] };
    let a = snaps[0], b = snaps[snaps.length - 1];
    for (let i = snaps.length - 1; i > 0; i--) {
      if (snaps[i - 1].time <= renderTime) { a = snaps[i - 1]; b = snaps[i]; break; }
    }
    const t = b.time === a.time ? 1 : Math.max(0, Math.min(1, (renderTime - a.time) / (b.time - a.time)));
    const lerpList = (ka) => {
      const out = [];
      for (const [id, eb] of b[ka]) {
        const ea = a[ka].get(id);
        if (!ea || Math.hypot(eb.x - ea.x, eb.y - ea.y) > 100) { out.push(eb); continue; }
        out.push({ ...eb, x: ea.x + (eb.x - ea.x) * t, y: ea.y + (eb.y - ea.y) * t });
      }
      return out;
    };
    return { players: lerpList('players'), monsters: lerpList('monsters') };
  }

  // ------------------------------------------------------------ boucle
  let lastFrame = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    resize();
    if (map && me && self) {
      update(dt, now);
      render(dt);
    } else if (myId) {
      ctx.fillStyle = '#070b14'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(innerWidth * dpr), h = Math.floor(innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function update(dt, now) {
    // Visée : de la position du joueur vers la souris.
    const sx = self.x - cam.x, sy = self.y - cam.y;
    aim = Math.atan2(mouse.y - sy, mouse.x - sx);

    const mv = typing() ? { dx: 0, dy: 0 } : readMovement();
    // Prédiction locale du mouvement (le serveur corrige si besoin).
    if (!me.dead && me.delay <= 0 && (mv.dx || mv.dy)) {
      const len = Math.hypot(mv.dx, mv.dy);
      const dx = (mv.dx / len) * me.speed * dt, dy = (mv.dy / len) * me.speed * dt;
      if (!blocked(self.x + dx, self.y, RADIUS)) self.x += dx;
      if (!blocked(self.x, self.y + dy, RADIUS)) self.y += dy;
    }
    const changed = mv.dx !== lastInput.dx || mv.dy !== lastInput.dy;
    if (changed || (Math.abs(aim - lastInput.a) > 0.08 && now - lastInputSent > 100)) {
      lastInput = { ...mv, a: aim };
      lastInputSent = now;
      send({ t: 'input', dx: mv.dx, dy: mv.dy, a: +aim.toFixed(3) });
    }
    if (mouse.down && !typing()) useSkill('slash');

    const vw = innerWidth, vh = innerHeight;
    cam.x = Math.max(0, Math.min(map.w * TILE - vw, self.x - vw / 2));
    cam.y = Math.max(0, Math.min(map.h * TILE - vh, self.y - vh / 2));
    if (map.w * TILE < vw) cam.x = (map.w * TILE - vw) / 2;
    if (map.h * TILE < vh) cam.y = (map.h * TILE - vh) / 2;

    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i];
      e.life -= dt;
      if (e.k === 'text') { e.y -= 38 * dt; e.x += (e.vx || 0) * dt; }
      if (e.k === 'shard') { e.x += e.vx * dt; e.y += e.vy * dt; e.vy += 60 * dt; e.rot += e.vr * dt; }
      if (e.life <= 0) effects.splice(i, 1);
    }
    if (banner) { banner.t -= dt; if (banner.t <= 0) banner = null; }
  }

  // ------------------------------------------------------------ rendu
  function render() {
    const vw = innerWidth, vh = innerHeight;
    const t = performance.now() / 1000;
    ctx.fillStyle = '#05070d'; ctx.fillRect(0, 0, vw, vh);
    ctx.save();
    ctx.translate(-Math.round(cam.x), -Math.round(cam.y));
    ctx.drawImage(mapCanvas, 0, 0);
    drawMapSpecials(t);

    // Télégraphes (attaques de zone du boss)
    for (const tg of telegraphs) {
      ctx.fillStyle = `rgba(255,40,40,${0.12 + tg.k * 0.18})`;
      ctx.beginPath(); ctx.arc(tg.x, tg.y, tg.r, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,80,80,0.9)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = 'rgba(255,60,60,0.35)';
      ctx.beginPath(); ctx.arc(tg.x, tg.y, tg.r * tg.k, 0, 7); ctx.fill();
    }

    const { players, monsters } = interpolated();
    const drawables = [];
    for (const m of monsters) drawables.push({ y: m.y, draw: () => drawMonster(m, t) });
    for (const p of players) {
      if (p.i === myId) drawables.push({ y: self.y, draw: () => drawPlayer({ ...p, x: self.x, y: self.y, a: me.dead ? p.a : aim }, true, t) });
      else drawables.push({ y: p.y, draw: () => drawPlayer(p, false, t) });
    }
    drawables.sort((a, b) => a.y - b.y).forEach((d) => d.draw());

    drawEffects();
    ctx.restore();

    drawHUD(monsters, players, t);
  }

  function drawMapSpecials(t) {
    // Portail, cristal et marchand animés
    const x0 = Math.floor(cam.x / TILE) - 1, y0 = Math.floor(cam.y / TILE) - 1;
    const x1 = x0 + Math.ceil(innerWidth / TILE) + 2, y1 = y0 + Math.ceil(innerHeight / TILE) + 2;
    for (let y = Math.max(0, y0); y < Math.min(map.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(map.w, x1); x++) {
      const c = map.tiles[y][x];
      const px = x * TILE + 16, py = y * TILE + 16;
      if (c === 'G') {
        const open = me.unlocked > map.floor;
        ctx.fillStyle = open ? `rgba(120,240,255,${0.5 + 0.3 * Math.sin(t * 3 + x)})` : 'rgba(90,90,110,0.8)';
        ctx.fillRect(px - 16, py - 16, 32, 32);
        if (open) { ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fillRect(px - 2, py - 16 + ((t * 40 + x * 9) % 32), 4, 6); }
      } else if (c === 'C') {
        const bob = Math.sin(t * 2) * 4;
        ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(px, py + 12, 12, 5, 0, 0, 7); ctx.fill();
        const grd = ctx.createRadialGradient(px, py - 6 + bob, 2, px, py - 6 + bob, 34);
        grd.addColorStop(0, 'rgba(140,240,255,0.6)'); grd.addColorStop(1, 'rgba(140,240,255,0)');
        ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(px, py - 6 + bob, 34, 0, 7); ctx.fill();
        ctx.fillStyle = '#9ff3ff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(px, py - 26 + bob); ctx.lineTo(px + 9, py - 6 + bob); ctx.lineTo(px, py + 8 + bob); ctx.lineTo(px - 9, py - 6 + bob); ctx.closePath(); ctx.fill(); ctx.stroke();
        label('Téléporteur [T]', px, py - 34, '#9ff3ff', 11);
      } else if (c === 'M') {
        ctx.fillStyle = '#7a4b2a'; ctx.fillRect(px - 15, py - 4, 30, 14);
        ctx.fillStyle = '#c23b3b'; ctx.fillRect(px - 17, py - 22, 34, 8);
        ctx.fillStyle = '#f1d3a8'; ctx.beginPath(); ctx.arc(px, py - 8, 7, 0, 7); ctx.fill();
        label('Marchand [B]', px, py - 30, '#ffd76a', 11);
      }
    }
  }

  function label(text, x, y, color, size) {
    ctx.font = `600 ${size}px Segoe UI, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.strokeText(text, x, y);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  }

  function hpBar(x, y, w, h, ratio, color) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = color || (ratio > 0.5 ? '#5be36b' : ratio > 0.2 ? '#f2d43c' : '#f04a4a');
    ctx.fillRect(x, y, w * Math.max(0, ratio), h);
  }

  const WEAPON_COLORS = ['#c7ccd4', '#e3e8ef', '#7fd0ff', '#b98cff', '#ffe27a', '#ffffff'];

  function drawPlayer(p, isMe, t) {
    if (p.d) return;
    const { x, y } = p;
    const myParty = me.party.length && snaps.length && (snaps[snaps.length - 1].players.get(myId) || {}).g;
    const ally = !isMe && p.g && p.g === myParty;
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(x, y + 12, 12, 5, 0, 0, 7); ctx.fill();
    if (isMe) {
      ctx.strokeStyle = 'rgba(90,220,255,0.6)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(x, y + 12, 16, 7, 0, 0, 7); ctx.stroke();
    }
    const race = races[p.r] || races.humain;
    const outline = isMe ? '#4fd1ff' : ally ? '#5dff8f' : race.look.accent;
    drawAvatar(ctx, x, y, race.look, p.a, outline, WEAPON_COLORS[p.w] || '#ccc', t);

    label(`${p.n}  Nv.${p.l}`, x, y - 32, isMe ? '#bff0ff' : ally ? '#9dffbd' : '#ffffff', 12);
    hpBar(x - 18, y - 28, 36, 4, p.h / p.H);
  }

  // Dessine un personnage selon sa race (utilisé en jeu et sur l'écran de création).
  function drawAvatar(g, x, y, look, a, outline, swordColor, t) {
    const dwarf = look.feature === 'dwarf';
    const bodyR = dwarf ? 12.5 : 11;
    const headY = dwarf ? y - 6 : y - 9;
    const hx = x + Math.cos(a) * 10, hy = y + Math.sin(a) * 10;
    const behind = Math.sin(a) < 0;
    const drawSword = () => {
      g.strokeStyle = swordColor; g.lineWidth = 3; g.lineCap = 'round';
      g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx + Math.cos(a) * 24, hy + Math.sin(a) * 24); g.stroke();
      g.strokeStyle = '#6b4a2b'; g.lineWidth = 4;
      g.beginPath(); g.moveTo(hx - Math.cos(a + 1.57) * 5, hy - Math.sin(a + 1.57) * 5); g.lineTo(hx + Math.cos(a + 1.57) * 5, hy + Math.sin(a + 1.57) * 5); g.stroke();
    };
    const tri = (x1, y1, x2, y2, x3, y3, fill) => { g.fillStyle = fill; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.lineTo(x3, y3); g.closePath(); g.fill(); };

    // queue de Félys (derrière le corps)
    if (look.feature === 'cat') {
      const sw = Math.sin(t * 3) * 5;
      g.strokeStyle = look.hair; g.lineWidth = 4; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x - 6, y + 8); g.quadraticCurveTo(x - 18, y + 6 + sw, x - 16, y - 6 + sw); g.stroke();
    }
    if (behind) drawSword();

    // corps (manteau)
    g.fillStyle = look.coat;
    g.beginPath(); g.arc(x, y + 2, bodyR, 0, 7); g.fill();
    g.strokeStyle = outline; g.lineWidth = 2; g.stroke();
    if (look.feature === 'horns') { // écailles
      g.fillStyle = look.accent;
      for (const [ox, oy] of [[-4, 0], [3, 3], [-1, 7], [5, -2]]) { g.beginPath(); g.arc(x + ox, y + 2 + oy, 1.5, 0, 7); g.fill(); }
    }
    if (look.feature === 'fins') { // nageoires latérales
      tri(x - bodyR, y, x - bodyR - 7, y - 4, x - bodyR, y + 7, look.accent);
      tri(x + bodyR, y, x + bodyR + 7, y - 4, x + bodyR, y + 7, look.accent);
    }

    // oreilles pointues (derrière la tête)
    if (look.feature === 'elf') {
      tri(x - 5, headY - 1, x - 14, headY - 6, x - 5, headY + 3, look.skin);
      tri(x + 5, headY - 1, x + 14, headY - 6, x + 5, headY + 3, look.skin);
    }
    // tête
    g.fillStyle = look.skin; g.beginPath(); g.arc(x, headY, 7, 0, 7); g.fill();
    g.fillStyle = look.hair; g.beginPath(); g.arc(x, headY - 2, 7, Math.PI, 0); g.fill();
    // yeux, orientés vers la visée
    if (Math.sin(a) > -0.4) {
      g.fillStyle = look.feature === 'cat' ? '#3a8a2a' : look.feature === 'horns' ? '#ffcc33' : '#1a1a1a';
      const ex = Math.cos(a) * 2;
      g.fillRect(x - 3.5 + ex, headY, 2, 2); g.fillRect(x + 1.5 + ex, headY, 2, 2);
    }
    switch (look.feature) {
      case 'dwarf': // barbe
        g.fillStyle = look.hair;
        g.beginPath(); g.moveTo(x - 6, headY + 2); g.lineTo(x + 6, headY + 2); g.lineTo(x, headY + 12); g.closePath(); g.fill();
        break;
      case 'horns':
        g.strokeStyle = '#f2e6c8'; g.lineWidth = 2.5; g.lineCap = 'round';
        g.beginPath(); g.moveTo(x - 4, headY - 6); g.quadraticCurveTo(x - 10, headY - 12, x - 7, headY - 16); g.stroke();
        g.beginPath(); g.moveTo(x + 4, headY - 6); g.quadraticCurveTo(x + 10, headY - 12, x + 7, headY - 16); g.stroke();
        break;
      case 'cat':
        tri(x - 7, headY - 3, x - 5, headY - 13, x - 1, headY - 6, look.hair);
        tri(x + 7, headY - 3, x + 5, headY - 13, x + 1, headY - 6, look.hair);
        tri(x - 6, headY - 4, x - 5, headY - 10, x - 2.5, headY - 6, '#f5b5b5');
        tri(x + 6, headY - 4, x + 5, headY - 10, x + 2.5, headY - 6, '#f5b5b5');
        break;
      case 'fins': // crête
        tri(x - 3, headY - 6, x, headY - 15, x + 4, headY - 6, look.accent);
        break;
      default: break;
    }
    if (!behind) drawSword();
  }

  function drawMonster(m, t) {
    const { x, y, r } = m;
    const bob = Math.sin(t * 6 + m.i) * 1.5;
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(x, y + r * 0.8, r, r * 0.4, 0, 0, 7); ctx.fill();
    if (m.e) { ctx.fillStyle = `rgba(255,40,40,${0.25 + 0.15 * Math.sin(t * 10)})`; ctx.beginPath(); ctx.arc(x, y, r + 10, 0, 7); ctx.fill(); }
    ctx.save();
    ctx.translate(x, y + bob);
    const face = Math.cos(m.a) < 0 ? -1 : 1;
    ctx.scale(face, 1);
    const c = m.c, dark = shade(c, -45), light = shade(c, 40);
    ctx.lineWidth = 2; ctx.strokeStyle = dark;
    const eye = (ex, ey, col) => { ctx.fillStyle = col || (m.t ? '#ff3030' : '#111'); ctx.beginPath(); ctx.arc(ex, ey, Math.max(2, r * 0.12), 0, 7); ctx.fill(); };
    switch (m.s) {
      case 'boar':
        ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(0, 0, r * 1.15, r * 0.8, 0, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = light; ctx.beginPath(); ctx.ellipse(r * 0.9, r * 0.1, r * 0.4, r * 0.35, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(r * 0.9, r * 0.3); ctx.lineTo(r * 1.2, -r * 0.1); ctx.stroke();
        eye(r * 0.55, -r * 0.25);
        break;
      case 'wolf':
        ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(0, 0, r * 1.2, r * 0.7, 0, 0, 7); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(r * 0.5, -r * 0.5); ctx.lineTo(r * 0.7, -r * 1.1); ctx.lineTo(r * 0.95, -r * 0.45); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-r * 1.1, 0); ctx.lineTo(-r * 1.7, -r * 0.4); ctx.lineTo(-r * 1.1, r * 0.2); ctx.fill();
        eye(r * 0.8, -r * 0.15);
        break;
      case 'wasp':
        ctx.fillStyle = 'rgba(230,240,255,0.6)';
        ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.9, r * 0.5, r * 0.8 + Math.sin(t * 40) * 2, 0.4, 0, 7); ctx.fill();
        ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(0, 0, r * 1.1, r * 0.7, 0, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#222'; for (let i = -1; i <= 1; i++) ctx.fillRect(i * r * 0.4 - 2, -r * 0.6, 4, r * 1.2);
        eye(r * 0.75, -r * 0.1, m.t ? '#ff3030' : '#300');
        break;
      case 'golem':
        ctx.fillStyle = c; ctx.fillRect(-r, -r, r * 2, r * 2); ctx.strokeRect(-r, -r, r * 2, r * 2);
        ctx.fillStyle = light; ctx.fillRect(-r, -r, r * 2, r * 0.4);
        eye(r * 0.4, -r * 0.2, '#ffef7a'); eye(-r * 0.1, -r * 0.2, '#ffef7a');
        break;
      case 'skeleton':
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, -r * 0.35, r * 0.65, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillRect(-r * 0.35, r * 0.2, r * 0.7, r * 0.9);
        ctx.strokeStyle = '#444'; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-r * 0.35, r * 0.4 + i * r * 0.25); ctx.lineTo(r * 0.35, r * 0.4 + i * r * 0.25); ctx.stroke(); }
        eye(r * 0.25, -r * 0.4, '#111'); eye(-r * 0.15, -r * 0.4, '#111');
        if (m.t) { ctx.fillStyle = '#ff3030'; ctx.beginPath(); ctx.arc(r * 0.25, -r * 0.4, 2, 0, 7); ctx.fill(); }
        break;
      case 'beetle':
        ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(0, 0, r * 1.1, r * 0.9, 0, 0, 7); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = dark; ctx.beginPath(); ctx.moveTo(-r * 1.1, 0); ctx.lineTo(r * 0.6, 0); ctx.stroke();
        ctx.fillStyle = dark; ctx.beginPath(); ctx.arc(r * 0.9, 0, r * 0.4, 0, 7); ctx.fill();
        eye(r * 1.05, -r * 0.15);
        break;
      case 'lizard':
        ctx.fillStyle = c;
        ctx.beginPath(); ctx.moveTo(-r * 0.6, r * 0.3); ctx.quadraticCurveTo(-r * 1.8, r * 0.6, -r * 1.9, -r * 0.2); ctx.lineTo(-r * 0.5, -r * 0.1); ctx.fill();
        ctx.beginPath(); ctx.ellipse(0, 0, r * 0.8, r, 0, 0, 7); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(r * 0.6, -r * 0.7, r * 0.6, r * 0.4, 0, 0, 7); ctx.fill(); ctx.stroke();
        eye(r * 0.8, -r * 0.8, '#ffdd33');
        break;
      case 'wisp': {
        const grd = ctx.createRadialGradient(0, 0, 1, 0, 0, r * 2);
        grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.35, c); grd.addColorStop(1, 'rgba(150,240,255,0)');
        ctx.fillStyle = grd; ctx.beginPath(); ctx.arc(0, 0, r * 2, 0, 7); ctx.fill();
        eye(r * 0.3, -r * 0.1, '#124');
        break;
      }
      case 'knight':
        ctx.fillStyle = dark; ctx.beginPath(); ctx.arc(0, r * 0.2, r, 0, 7); ctx.fill();
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, -r * 0.3, r * 0.75, 0, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#111'; ctx.fillRect(-r * 0.1, -r * 0.45, r * 0.75, r * 0.18);
        ctx.strokeStyle = light; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(r * 0.8, r * 0.6); ctx.lineTo(r * 1.6, -r * 0.6); ctx.stroke();
        if (m.t) { ctx.fillStyle = '#ff3030'; ctx.fillRect(r * 0.3, -r * 0.43, r * 0.2, r * 0.12); }
        break;
      case 'drake':
        ctx.fillStyle = light;
        ctx.beginPath(); ctx.moveTo(-r * 0.2, -r * 0.2); ctx.lineTo(-r * 1.4, -r * (1.2 + Math.sin(t * 8) * 0.3)); ctx.lineTo(-r * 0.9, r * 0.1); ctx.fill();
        ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(0, 0, r * 1.1, r * 0.7, 0, 0, 7); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(r * 1.0, -r * 0.4, r * 0.5, r * 0.35, -0.3, 0, 7); ctx.fill(); ctx.stroke();
        eye(r * 1.1, -r * 0.5, '#fff27a');
        break;
      default:
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill(); ctx.stroke();
    }
    if (m.b) {
      // couronne de boss
      ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#8a6a00'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-r * 0.5, -r * 1.05); ctx.lineTo(-r * 0.5, -r * 1.45); ctx.lineTo(-r * 0.25, -r * 1.25); ctx.lineTo(0, -r * 1.55); ctx.lineTo(r * 0.25, -r * 1.25); ctx.lineTo(r * 0.5, -r * 1.45); ctx.lineTo(r * 0.5, -r * 1.05); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
    if (!m.b) {
      label(m.n, x, y - r - 12, m.t ? '#ff9a9a' : '#ffe9a8', 11);
      hpBar(x - 18, y - r - 8, 36, 4, m.h / m.H, '#e04848');
    }
  }

  function drawEffects() {
    for (const e of effects) {
      const k = e.life / e.max;
      if (e.k === 'skill') {
        const p = snaps.length && snaps[snaps.length - 1].players.get(e.p);
        const ox = e.p === myId ? self.x : p ? p.x : e.x, oy = e.p === myId ? self.y : p ? p.y : e.y;
        ctx.save();
        ctx.globalAlpha = k;
        ctx.shadowColor = e.color; ctx.shadowBlur = 18;
        ctx.strokeStyle = e.color; ctx.lineCap = 'round';
        if (e.dash) {
          ctx.lineWidth = 14 * k + 2;
          ctx.beginPath(); ctx.moveTo(e.x - Math.cos(e.a) * e.dash, e.y - Math.sin(e.a) * e.dash); ctx.lineTo(e.x, e.y); ctx.stroke();
        } else if (e.arc >= 360) {
          ctx.lineWidth = 8 * k + 2;
          ctx.beginPath(); ctx.arc(ox, oy, e.range * (1.1 - k * 0.3), 0, 7); ctx.stroke();
        } else {
          const half = (e.arc * Math.PI) / 360;
          const sweep = 1 - k;
          ctx.lineWidth = 9 * k + 2;
          ctx.beginPath(); ctx.arc(ox, oy, e.range, e.a - half, e.a - half + half * 2 * Math.min(1, sweep * 2.5)); ctx.stroke();
          ctx.lineWidth = 2; ctx.globalAlpha = k * 0.5;
          ctx.beginPath(); ctx.arc(ox, oy, e.range * 0.65, e.a - half, e.a + half); ctx.stroke();
        }
        ctx.restore();
      } else if (e.k === 'text') {
        ctx.save(); ctx.globalAlpha = Math.min(1, k * 2);
        if (e.glow) { ctx.shadowColor = e.color; ctx.shadowBlur = 14; }
        ctx.font = `800 ${e.size}px Segoe UI, sans-serif`; ctx.textAlign = 'center';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.strokeText(e.text, e.x, e.y);
        ctx.fillStyle = e.color; ctx.fillText(e.text, e.x, e.y);
        ctx.restore();
      } else if (e.k === 'shard') {
        ctx.save(); ctx.globalAlpha = Math.min(1, k * 1.5);
        ctx.translate(e.x, e.y); ctx.rotate(e.rot);
        ctx.fillStyle = e.color; ctx.shadowColor = e.color; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.moveTo(0, -e.size); ctx.lineTo(e.size * 0.8, e.size * 0.6); ctx.lineTo(-e.size * 0.8, e.size * 0.6); ctx.closePath(); ctx.fill();
        ctx.restore();
      } else if (e.k === 'ring') {
        ctx.save(); ctx.globalAlpha = k;
        ctx.strokeStyle = e.color; ctx.lineWidth = 4; ctx.shadowColor = e.color; ctx.shadowBlur = 12;
        ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (1.2 - k * 0.6), 0, 7); ctx.stroke();
        ctx.restore();
      } else if (e.k === 'mswing') {
        ctx.save(); ctx.globalAlpha = k;
        ctx.strokeStyle = '#ff6b6b'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(e.x, e.y, e.r, e.a - 0.7, e.a + 0.7); ctx.stroke();
        ctx.restore();
      }
    }
  }

  // ---------------------------------------------------------------- HUD
  function drawHUD(monsters, players, t) {
    const vw = innerWidth, vh = innerHeight;
    for (const e of effects) if (e.k === 'flash') { ctx.fillStyle = `rgba(255,0,0,${(e.life / e.max) * 0.25})`; ctx.fillRect(0, 0, vw, vh); }

    // --- Barre de vie du joueur (en haut à gauche)
    const x = 16, y = 16, w = 300;
    ctx.fillStyle = 'rgba(5,10,22,0.7)';
    roundRect(x, y, w + 24, 96, 8); ctx.fill();
    ctx.font = '700 15px Segoe UI, sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
    const myName = (snaps.length && snaps[snaps.length - 1].players.get(myId) || {}).n || '';
    ctx.fillText(myName, x + 12, y + 22);
    ctx.font = '600 12px Segoe UI, sans-serif'; ctx.fillStyle = '#9fd4ff'; ctx.textAlign = 'right';
    ctx.fillText(`${(races[me.race] || {}).name || ''} · Niv. ${me.lvl}`, x + w + 12, y + 22);
    const hr = me.hp / me.maxHp;
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x + 12, y + 30, w, 14);
    const grd = ctx.createLinearGradient(x + 12, 0, x + 12 + w, 0);
    const col = hr > 0.5 ? ['#3ccf5a', '#8cff7a'] : hr > 0.2 ? ['#d9b11e', '#ffe46a'] : ['#c42626', '#ff6a6a'];
    grd.addColorStop(0, col[0]); grd.addColorStop(1, col[1]);
    ctx.fillStyle = grd; ctx.fillRect(x + 12, y + 30, w * Math.max(0, hr), 14);
    ctx.font = '700 11px Segoe UI, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.fillText(`${me.hp} / ${me.maxHp}`, x + 12 + w / 2, y + 41);
    // XP
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x + 12, y + 50, w, 5);
    ctx.fillStyle = '#5ab8ff'; ctx.fillRect(x + 12, y + 50, w * (me.xp / me.xpNext), 5);
    ctx.textAlign = 'left'; ctx.font = '600 12px Segoe UI, sans-serif';
    ctx.fillStyle = '#ffd76a'; ctx.fillText(`${me.col} Col`, x + 12, y + 74);
    ctx.fillStyle = '#ff9fb8'; ctx.fillText(`Potions ${me.potions}`, x + 92, y + 74);
    ctx.fillStyle = '#b9c6d8'; ctx.fillText(`ATK ${me.atk}  DEF ${me.def}`, x + 180, y + 74);
    ctx.fillStyle = '#7d8ea8'; ctx.fillText(`XP ${me.xp}/${me.xpNext} · ${me.online} en ligne`, x + 12, y + 90);

    // --- Groupe
    let py = y + 110;
    for (const q of me.party) {
      if (q.n === myName) continue;
      ctx.fillStyle = 'rgba(5,10,22,0.6)'; roundRect(x, py, 200, 30, 6); ctx.fill();
      ctx.font = '600 11px Segoe UI, sans-serif'; ctx.fillStyle = '#9dffbd'; ctx.textAlign = 'left';
      ctx.fillText(`${q.n} Nv.${q.l}${q.f !== me.floor ? ` (ét.${q.f})` : ''}`, x + 8, py + 13);
      hpBar(x + 8, py + 18, 184, 5, q.h / q.H);
      py += 34;
    }

    // --- Titre de l'étage
    ctx.textAlign = 'center';
    label(`ÉTAGE ${map.floor} · ${me.inTown ? map.town + ' (zone sûre)' : map.name}`, vw / 2, 26, me.inTown ? '#9dffbd' : '#e8eef7', 14);

    // --- Barre du boss (style raid)
    const boss = monsters.find((m) => m.b);
    if (boss && self.y < map.arena.y1 + 300) {
      const bw = Math.min(560, vw - 420), bx = vw / 2 - bw / 2, by = 44;
      label(boss.n + (boss.e ? '  — ENRAGÉ' : ''), vw / 2, by + 2, boss.e ? '#ff7070' : '#ffd23f', 14);
      const segs = 4, seg = 1 / segs, ratio = boss.h / boss.H;
      for (let i = 0; i < segs; i++) {
        const r = Math.max(0, Math.min(1, (ratio - i * seg) / seg));
        const sx = bx + (bw / segs) * i + 2, sw = bw / segs - 4;
        ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(sx, by + 8, sw, 10);
        ctx.fillStyle = '#e03a3a'; ctx.fillRect(sx, by + 8, sw * r, 10);
      }
    }

    // --- Mini-carte
    const mw = 192, mh = 144, mx = vw - mw - 16, my = 16;
    ctx.globalAlpha = 0.85; ctx.drawImage(miniCanvas, mx, my, mw, mh); ctx.globalAlpha = 1;
    ctx.strokeStyle = '#3a5a8f'; ctx.lineWidth = 2; ctx.strokeRect(mx, my, mw, mh);
    const sc = mw / (map.w * TILE);
    for (const m of monsters) { ctx.fillStyle = m.b ? '#ffd23f' : '#ff5a5a'; ctx.fillRect(mx + m.x * sc - (m.b ? 2 : 1), my + m.y * sc - (m.b ? 2 : 1), m.b ? 5 : 2, m.b ? 5 : 2); }
    for (const p of players) if (p.i !== myId) { ctx.fillStyle = '#c9a8ff'; ctx.fillRect(mx + p.x * sc - 1.5, my + p.y * sc - 1.5, 3, 3); }
    ctx.fillStyle = '#4fd1ff'; ctx.beginPath(); ctx.arc(mx + self.x * sc, my + self.y * sc, 3, 0, 7); ctx.fill();

    // --- Barre d'arts d'épée
    const order = ['slash', 's1', 's2', 's3', 's4', 's5'];
    const size = 54, gap = 8, total = order.length * (size + gap) + size;
    let sx = vw / 2 - total / 2;
    const sy = vh - size - 20;
    for (const id of order) {
      const s = defs.skills[id];
      const locked = me.lvl < s.level;
      const cd = me.cds[id] || 0;
      const cdMax = s.cd * me.cdMul;
      ctx.fillStyle = 'rgba(5,10,22,0.8)'; roundRect(sx, sy, size, size, 8); ctx.fill();
      ctx.strokeStyle = locked ? '#333' : s.color; ctx.lineWidth = 2; roundRect(sx, sy, size, size, 8); ctx.stroke();
      // icône : arc stylisé de la couleur de la technique
      ctx.save(); ctx.globalAlpha = locked ? 0.25 : 1;
      ctx.strokeStyle = s.color; ctx.lineWidth = 4; ctx.shadowColor = s.color; ctx.shadowBlur = locked ? 0 : 8;
      ctx.beginPath();
      if (s.arc >= 360 && !s.dash) ctx.arc(sx + size / 2, sy + size / 2, 13, 0, 7);
      else if (s.dash) { ctx.moveTo(sx + 12, sy + size - 14); ctx.lineTo(sx + size - 12, sy + 14); }
      else ctx.arc(sx + size / 2, sy + size / 2 + 6, 16, -Math.PI * 0.9, -Math.PI * 0.1);
      ctx.stroke();
      ctx.restore();
      if (cd > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(sx, sy + size * (1 - cd / cdMax), size, size * (cd / cdMax));
        ctx.font = '700 15px Segoe UI'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
        ctx.fillText(cd.toFixed(cd < 1 ? 1 : 0), sx + size / 2, sy + size / 2 + 5);
      }
      ctx.font = '700 10px Segoe UI'; ctx.textAlign = 'left'; ctx.fillStyle = '#cfe';
      ctx.fillText(s.key, sx + 4, sy + 12);
      if (locked) { ctx.textAlign = 'center'; ctx.fillStyle = '#889'; ctx.fillText(`Nv.${s.level}`, sx + size / 2, sy + size - 6); }
      // infobulle au survol
      if (mouse.x > sx && mouse.x < sx + size && mouse.y > sy && mouse.y < sy + size) {
        label(`${s.name} — x${s.mult}${s.hits > 1 ? ` ×${s.hits} coups` : ''} · recharge ${+(s.cd * me.cdMul).toFixed(1)}s`, vw / 2, sy - 30, '#fff', 13);
      }
      sx += size + gap;
    }
    // potion
    ctx.fillStyle = 'rgba(5,10,22,0.8)'; roundRect(sx, sy, size, size, 8); ctx.fill();
    ctx.strokeStyle = '#ff7aa8'; ctx.lineWidth = 2; roundRect(sx, sy, size, size, 8); ctx.stroke();
    ctx.fillStyle = '#ff5f8f'; ctx.beginPath(); ctx.arc(sx + size / 2, sy + size / 2 + 5, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#ddd'; ctx.fillRect(sx + size / 2 - 4, sy + 14, 8, 10);
    ctx.font = '700 10px Segoe UI'; ctx.textAlign = 'left'; ctx.fillStyle = '#cfe'; ctx.fillText('E', sx + 4, sy + 12);
    ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.fillText(`${me.potions}`, sx + size - 5, sy + size - 5);

    // délai post-technique
    if (me.delay > 0) label('Délai post-technique...', vw / 2, sy - 12, '#ffb36b', 12);
    if (me.inTown) label('Zone sûre · [B] Boutique · [T] Téléporteur · [H] Aide', vw / 2, sy - 12, '#9dffbd', 12);

    // --- Bannière
    if (banner) {
      ctx.save(); ctx.globalAlpha = Math.min(1, banner.t);
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, vh * 0.28, vw, 90);
      ctx.textAlign = 'center';
      ctx.font = '800 34px Segoe UI'; ctx.fillStyle = '#fff'; ctx.shadowColor = '#4fd1ff'; ctx.shadowBlur = 20;
      ctx.fillText(banner.title, vw / 2, vh * 0.28 + 42);
      ctx.font = '600 16px Segoe UI'; ctx.fillStyle = '#bfe8ff'; ctx.shadowBlur = 0;
      ctx.fillText(banner.sub, vw / 2, vh * 0.28 + 72);
      ctx.restore();
    }

    // --- Mort
    if (me.dead) {
      ctx.fillStyle = 'rgba(60,0,0,0.45)'; ctx.fillRect(0, 0, vw, vh);
      ctx.textAlign = 'center'; ctx.font = '800 40px Segoe UI'; ctx.fillStyle = '#ff6b6b';
      ctx.fillText('VOUS AVEZ ÉTÉ VAINCU', vw / 2, vh / 2 - 10);
      ctx.font = '600 16px Segoe UI'; ctx.fillStyle = '#fff';
      ctx.fillText(`Résurrection en ville dans ${Math.max(0, me.deadT).toFixed(0)} s`, vw / 2, vh / 2 + 22);
    }
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
})();
