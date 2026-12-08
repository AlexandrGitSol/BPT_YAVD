import pg from 'pg';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export async function storage(dir, seed) {
  const db = new pg.Client({connectionString:process.env.DATABASE_URL, keepAlive:true, query_timeout:15000});
  // A lost connection also loses the exclusive writer lock.
  db.on('error', () => process.exit(1));
  await db.connect();
  const lock = await db.query('SELECT pg_try_advisory_lock(31842, 1) AS acquired');
  if (!lock.rows[0].acquired) throw Error('Партия уже открыта другим сервером');
  await db.query(`
    CREATE TABLE IF NOT EXISTS bpt_game (
      id integer PRIMARY KEY CHECK (id=1), revision bigint NOT NULL, snapshot json NOT NULL);
    CREATE TABLE IF NOT EXISTS bpt_actions (
      id text PRIMARY KEY, result json NOT NULL);
    CREATE TABLE IF NOT EXISTS bpt_media (id text PRIMARY KEY, payload bytea NOT NULL);
    CREATE TABLE IF NOT EXISTS bpt_archive (
      revision bigint PRIMARY KEY, saved_at timestamptz DEFAULT now(), snapshot json NOT NULL)`);
  let [row] = (await db.query('SELECT revision, snapshot::text FROM bpt_game')).rows;
  if (row && !seed) throw Error('В PostgreSQL уже есть партия');
  if (!row) {
    const source = process.env.BPT_SQLITE || fileURLToPath(new URL('game.sqlite', dir));
    if (process.env.BPT_SQLITE || (!seed && existsSync(source))) {
      const {DatabaseSync} = await import('node:sqlite');
      const old = new DatabaseSync(source,{readOnly:true});
      try { row = old.prepare('SELECT revision,snapshot FROM game WHERE id=1').get(); }
      finally { old.close(); }
      if (!row || !JSON.parse(row.snapshot).users) throw Error('Некорректная исходная партия');
    } else row = {revision:1,snapshot:JSON.stringify(seed())};
    await db.query('INSERT INTO bpt_game VALUES (1,$1,$2)',[row.revision,row.snapshot]);
  }
  row.revision = Number(row.revision);
  return {
    row,
    async previous(id) {
      return (await db.query('SELECT result FROM bpt_actions WHERE id=$1',[id])).rows[0]?.result;
    },
    async attachment(id) {
      return (await db.query('SELECT payload FROM bpt_media WHERE id=$1',[id])).rows[0]?.payload;
    },
    async commit(revision,snapshot,archive,id,result,files=[]) {
      // Archive, state and retry receipt must become durable together.
      try {
        await db.query('BEGIN');
        for(const [key,bytes] of files) await db.query('INSERT INTO bpt_media VALUES ($1,$2) ON CONFLICT DO NOTHING',[key,bytes]);
        if (archive) {
          await db.query('INSERT INTO bpt_archive(revision,snapshot) SELECT revision,snapshot FROM bpt_game');
        }
        const update = await db.query(
          'UPDATE bpt_game SET revision=revision+1,snapshot=$1 WHERE id=1 AND revision=$2',[snapshot,revision]);
        if (!update.rowCount) throw Error('Версия базы изменилась');
        if (id) await db.query('INSERT INTO bpt_actions VALUES ($1,$2)',[id,JSON.stringify(result)]);
        await db.query('COMMIT');
      } catch(error) {
        // Commit status can be ambiguous after a timeout. Reload on restart.
        console.error('Ошибка записи PostgreSQL',error.code);
        process.exit(1);
      }
    }
  };
}
