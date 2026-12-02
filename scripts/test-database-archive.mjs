import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
import pg from "pg";
const source = new URL(process.env.TEST_DATABASE_URL);
assert.notEqual(source.href, new URL(process.env.DATABASE_URL).href);
const destination = "bpt_restore_test_" + randomBytes(8).toString("hex");
const dir = await mkdtemp(join(tmpdir(),"bpt-restore-"));
const file = join(dir,"session.dump");
const env = { ...process.env, DATABASE_URL: source.href };
const client = new pg.Client({ connectionString: source.href });
const targetUrl = new URL(source); targetUrl.pathname = "/" + destination;
const copy = new pg.Client({ connectionString: targetUrl.href });
let restored = false;
try {
  await client.connect();
  const checksum = "SELECT md5(string_agg(to_jsonb(t)::text,'' ORDER BY id)) AS hash FROM ";
  const tables = ["participants", "corporations", "estates", "account_transfers", "map_tiles"];
  const before = [];
  for (const table of tables) before.push((await client.query(checksum + table + " t")).rows[0].hash);
  for (const args of [["backup", file], ["restore", file, destination]]) {
    const run = spawnSync(process.execPath, ["scripts/database-archive.mjs", ...args], { env, stdio: "inherit" });
    assert.equal(run.status, 0);
  }
  restored = true;
  await copy.connect();
  for (const [index,table] of tables.entries()) assert.equal((await copy.query(checksum + table + " t")).rows[0].hash, before[index]);
  console.log("Проверены все записи в пяти таблицах после восстановления.");
} finally {
  await copy.end();
  if (restored) await client.query('DROP DATABASE "' + destination + '"');
  await client.end();
  await rm(file, {force:true}); await rmdir(dir);
}
