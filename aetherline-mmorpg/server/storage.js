// Sauvegarde simple dans un fichier JSON (data/save.json).
// Pour un vrai déploiement, remplace ce module par une base de données (SQLite, PostgreSQL...).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Storage {
  constructor(file) {
    this.file = file;
    this.dirty = false;
    this.db = { world: { unlocked: 1 }, accounts: {} };
    try {
      if (fs.existsSync(file)) this.db = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      console.error('Sauvegarde illisible, nouveau monde créé :', e.message);
    }
    this.db.world ||= { unlocked: 1 };
    this.db.accounts ||= {};
  }

  loadWorld() { return this.db.world; }
  saveWorld(w) { this.db.world = w; this.dirty = true; }

  // Crée le compte s'il n'existe pas, sinon vérifie le mot de passe.
  async login(name, password, race) {
    const key = name.toLowerCase();
    const acc = this.db.accounts[key];
    if (!acc) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await scrypt(password, salt);
      this.db.accounts[key] = { name, salt, hash, data: { race }, created: Date.now() };
      this.dirty = true;
      return { ok: true, created: true, account: { key, name, data: { race } } };
    }
    const hash = await scrypt(password, acc.salt);
    const ok = crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(acc.hash, 'hex'));
    if (!ok) return { ok: false };
    return { ok: true, created: false, account: { key, name: acc.name, data: acc.data || {} } };
  }

  savePlayerData(key, data) {
    if (!this.db.accounts[key]) return;
    this.db.accounts[key].data = data;
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.db));
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }
}

function scrypt(password, salt) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 32, (err, buf) => (err ? reject(err) : resolve(buf.toString('hex')))));
}

module.exports = { Storage };
