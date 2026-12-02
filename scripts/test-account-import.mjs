import { io } from "socket.io-client";
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";

const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
const dir = await mkdtemp(join(tmpdir(), "bpt-roster-"));
const file = join(dir, "accounts.json");
const sockets = [];
let session;
async function api(path, body) {
  const response = await fetch("http://127.0.0.1:3101/api/" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal(response.status, 201, path);
  return response.json();
}
try {
  await db.connect();
  session = await api("admin/login", { code: "create" });
  const password = () => randomBytes(18).toString("base64url");
  const rows = Array.from({ length: 630 }, (_, i) => ({ login: "P" + i, password: password(), name: "Игрок " + i, corporation: "Корпорация " + Math.floor(i / 15) }));
  for (let slot = 1; slot <= 10; slot++) rows.push({ login: "INVESTOR" + slot, serviceRole: "INVESTOR", slot, password: password() });
  rows.push({ login: "SUPERADMIN", serviceRole: "SUPERADMIN", password: password() });
  await writeFile(file, JSON.stringify(rows), { mode: 0o600 });
  const imported = spawnSync(process.execPath, ["scripts/import-accounts.mjs", session.sessionId, file], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL }, stdio: "inherit" });
  assert.equal(imported.status, 0);
  const groups = await db.query("SELECT team_id, count(*)::int AS seats FROM participants WHERE session_id=$1 GROUP BY team_id", [session.sessionId]);
  assert.equal(groups.rowCount, 42);
  assert.ok(groups.rows.every(group => group.seats === 15));
  for (const i of [0, 629, 630, 639, 640]) {
    const { login, password } = rows[i];
    const account = await api("auth/login", { login, password });
    assert.equal(account.sessionId, session.sessionId);
    assert.equal(account.role, i < 630 ? "PLAYER" : "SERVICE");
    const me = await fetch("http://127.0.0.1:3101/api/auth/me", { headers: { authorization: "Bearer " + account.token } });
    assert.equal(me.status, 200);
  }
  if (process.env.BPT_LOAD_TEST === "1") {
    const tokens = [];
    for (let offset = 0; offset < 630; offset += 10) {
      await Promise.all(rows.slice(offset, offset + 10).map(async row => {
        const { token } = await api("auth/login", { login: row.login, password: row.password });
        tokens.push(token);
        const socket = io("http://127.0.0.1:3101", { auth: { token, screen: "platform" }, transports: ["websocket"], reconnection: false });
        sockets.push(socket);
        await new Promise((ok, fail) => {
          const timer = setTimeout(() => fail(new Error("Таймаут подключения")), 20000);
          socket.once("platform:ready", () => { clearTimeout(timer); ok(); });
          socket.once("connect_error", err => { clearTimeout(timer); fail(err); });
        });
      }));
    }
    const recipient = (await db.query("SELECT id FROM participants WHERE session_id=$1 LIMIT 1", [session.sessionId])).rows[0].id;
    const received = Promise.all(sockets.map(socket => new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error("Таймаут обновления")), 30000);
      socket.once("platform:changed", () => { clearTimeout(timer); ok(); });
    })));
    const start = performance.now();
    const response = await fetch("http://127.0.0.1:3101/api/wallets/transfers", {
      method: "POST", headers: { authorization: "Bearer " + session.token, "content-type":"application/json" },
      body: JSON.stringify({ destination: "player:" + recipient, amount: 1, key: crypto.randomUUID() }),
    });
    assert.equal(response.status, 201);
    await received;
    console.log("630 подключений получили обновление за", Math.round(performance.now()-start), "мс");
    const timings = await Promise.all(tokens.map(async token => {
      const started = performance.now();
      const response = await fetch("http://127.0.0.1:3101/api/portfolio", { method:"GET", headers: { authorization: "Bearer " + token } });
      await response.text();
      return { status: response.status, ms: performance.now()-started };
    }));
    assert.ok(timings.every(t => t.status === 200));
    async function mixed(path, token, body) {
      const result = await fetch("http://127.0.0.1:3101/api/" + path, { method: body ? "POST" : "GET", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: body && JSON.stringify(body) });
      assert.ok(result.ok, path + " " + result.status);
      return result.json();
    }
    const projector = await api("projector/login", { code: session.snapshot.codes.projector });
    await mixed("admin/start", session.token, {});
    const corporations = await mixed("corporations", session.token, {});
    const investors = await Promise.all(rows.slice(630, 640).map(row => api("auth/login", { login: row.login, password: row.password })));
    const mixedStart = performance.now();
    for (let wave = 0; wave < 10; wave++) {
      await Promise.all([
        ...investors.map((investor, index) => mixed("investments", investor.token, { corporationId: corporations[(wave * 10 + index) % corporations.length].id, amount: 1000, idempotencyKey: crypto.randomUUID() })),
        ...tokens.slice(wave * 63, wave * 63 + 63).map(token => mixed("map", token).then(map => assert.equal(map.tiles.length, 500))),
        mixed("projector/state", projector.token)
      ]);
    }
    const balances = await mixed("investor-accounts", session.token);
    assert.deepEqual(balances.map(row => row.balance), Array(10).fill(10000));
    console.log("100 инвестиций, 630 чтений карты, 10 обновлений проектора за", Math.round(performance.now()-mixedStart), "мс");
    for (const paths of [["map", "portfolio", "notifications", "wallets"], ["map?number=1", "portfolio", "notifications", "wallets?view=summary"]]) {
      const samples = paths.map(() => []);
      const failures = {};
      const begin = performance.now();
      const until = begin + 30000;
      await Promise.all(tokens.map(async (token, index) => {
        let turn = index;
        while (performance.now() < until) {
          const route = turn++ % paths.length;
          const sent = performance.now();
          try {
            const r = await fetch("http://127.0.0.1:3101/api/" + paths[route], {headers:{authorization:"Bearer " + token}, signal:AbortSignal.timeout(60000)});
            await r.arrayBuffer();
            if (!r.ok) throw Error("HTTP " + r.status);
            samples[route].push(performance.now()-sent);
          } catch (error) {
            failures[error.message] = (failures[error.message] || 0) + 1;
          }
        }
      }));
      const elapsed = (performance.now()-begin)/1000;
      const total = samples.flat().length;
      console.log(JSON.stringify({ elapsed, total, successfulRps: total/elapsed, failures, connected:sockets.filter(s=>s.connected).length, routes:paths.map((path,i)=>{
        const times=samples[i].sort((a,b)=>a-b);
        return {path,n:times.length,p50:times[Math.floor(times.length*.5)],p95:times[Math.floor(times.length*.95)],p99:times[Math.floor(times.length*.99)]};
      }) }));
      assert.equal(Object.keys(failures).length, 0);
    }
    console.log("630 одновременных запросов, p95", Math.round(timings.sort((a,b) => a.ms-b.ms)[598].ms), "мс");
  }
  console.log("Импорт 630 участников и вход игроков, инвесторов и суперадминистратора прошли.");
} finally {
  for (const socket of sockets) socket.disconnect();
  if (session) await db.query("UPDATE game_sessions SET status='FINISHED' WHERE id=$1", [session.sessionId]);
  await db.end();
  await rm(file, { force: true });
  const { rmdir } = await import("node:fs/promises");
  await rmdir(dir);
}
