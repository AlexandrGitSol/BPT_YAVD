import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';

export async function sqliteStorage(dir, seed) {
  const db = new DatabaseSync(fileURLToPath(new URL('sanya.sqlite', dir)));
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS bpt_game (
      id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, snapshot TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bpt_actions (id TEXT PRIMARY KEY, result TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bpt_media (id text PRIMARY KEY, payload BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS bpt_archive (
      revision INTEGER PRIMARY KEY, saved_at TEXT DEFAULT CURRENT_TIMESTAMP, snapshot TEXT NOT NULL)`);
  const select = db.prepare('SELECT revision, snapshot FROM bpt_game WHERE id=1');
  if (!select.get()) {
    db.prepare('INSERT OR IGNORE INTO bpt_game VALUES (1,1,?)').run(JSON.stringify(seed()));
  }
  const lookup = db.prepare('SELECT result FROM bpt_actions WHERE id=?');
  const save = db.prepare('UPDATE bpt_game SET revision=revision+1,snapshot=? WHERE id=1 AND revision=?');
  const archiveCurrent = db.prepare('INSERT INTO bpt_archive(revision,snapshot) SELECT revision,snapshot FROM bpt_game WHERE id=1');
  const receipt = db.prepare('INSERT INTO bpt_actions VALUES (?,?)');
  return {
    row:select.get(),
    async previous(id) {
      const match = lookup.get(id);
      return match && JSON.parse(match.result);
    },
    async attachment(id) {
      return db.prepare('SELECT payload FROM bpt_media WHERE id=?').get(id)?.payload;
    },
    async commit(revision,snapshot,archive,id,result,files=[]) {
      db.exec('BEGIN IMMEDIATE');
      try {
        for(const [key,bytes] of files) db.prepare('INSERT OR IGNORE INTO bpt_media VALUES (?,?)').run(key,bytes);
        if (archive) archiveCurrent.run();
        if (!save.run(snapshot,revision).changes) throw Error('Версия базы изменилась');
        if (id) receipt.run(id,JSON.stringify(result));
        db.exec('COMMIT');
      } catch(error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  };
}
