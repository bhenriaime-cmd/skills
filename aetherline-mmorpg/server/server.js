// Point d'entrée : serveur HTTP (fichiers du client) + WebSocket (jeu en temps réel).
//   npm start            -> http://localhost:3000

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { Storage } = require('./storage');
const { Game, TICK } = require('./game');
const { RACES, DEFAULT_RACE } = require('./data');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const storage = new Storage(process.env.SAVE_FILE || path.join(ROOT, 'data', 'save.json'));
const game = new Game(storage);

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/api/races') {
    // Liste des races pour l'écran de création de personnage.
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(RACES));
  }
  const file = path.normalize(path.join(PUBLIC, url === '/' ? 'index.html' : url));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });
const NAME_RE = /^[A-Za-z0-9_À-ÿ]{3,16}$/;

wss.on('connection', (ws) => {
  let player = null;
  let loggingIn = false;
  let msgCount = 0;
  const rate = setInterval(() => { msgCount = 0; }, 1000);

  ws.on('message', async (raw) => {
    if (++msgCount > 60) return; // limite : 60 messages par seconde
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (!player) {
      if (msg.t !== 'login' || loggingIn) return;
      const name = String(msg.name || '').trim();
      const password = String(msg.password || '');
      const race = Object.hasOwn(RACES, msg.race) ? msg.race : DEFAULT_RACE;
      if (!NAME_RE.test(name)) return reply(ws, 'Nom invalide (3 à 16 lettres, chiffres ou _).');
      if (password.length < 4 || password.length > 64) return reply(ws, 'Mot de passe : 4 à 64 caractères.');
      if (game.findPlayer(name)) return reply(ws, 'Ce personnage est déjà connecté.');
      loggingIn = true;
      try {
        const res = await storage.login(name, password, race);
        if (!res.ok) return reply(ws, 'Mot de passe incorrect.');
        if (ws.readyState !== 1) return;
        if (game.findPlayer(name)) return reply(ws, 'Ce personnage est déjà connecté.');
        player = game.addPlayer(ws, res.account);
        if (res.created) game.sysTo(player, `Nouveau personnage créé : ${RACES[player.race].name} (${RACES[player.race].title}). Bonne ascension !`);
      } finally { loggingIn = false; }
      return;
    }
    game.handle(player, msg);
  });

  ws.on('close', () => {
    clearInterval(rate);
    if (player) game.removePlayer(player);
  });
});

function reply(ws, error) {
  if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'loginError', error }));
}

setInterval(() => game.tick(), TICK * 1000);
setInterval(() => game.saveAll(), 30000);

function shutdown() {
  console.log('\nSauvegarde du monde...');
  game.saveAll();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, () => console.log(`Aetherline en ligne sur http://localhost:${PORT}`));
