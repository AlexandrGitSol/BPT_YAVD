import assert from "node:assert/strict";
import { io } from "socket.io-client";
import pg from "pg";

const base = "http://127.0.0.1:3101";
const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
const sockets = [];
const created = [];

async function request(path, body, expected = 201) {
  const response = await fetch(`${base}/api${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  assert.equal(response.status, expected, `${path}: ${JSON.stringify(data)}`);
  return data;
}

async function waitFor(check, message) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  throw new Error(message);
}

async function connect(token) {
  const socket = io(base, { auth: { token }, transports: ["websocket"], reconnection: false });
  sockets.push(socket);
  await new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); });
  await waitFor(async () => Number((await db.query("SELECT count(*)::int AS count FROM admin_presences WHERE socket_id = $1", [socket.id])).rows[0].count) === 1, "Admin presence did not register");
  return socket;
}

async function status(id) {
  return (await db.query("SELECT status FROM game_sessions WHERE id = $1", [id])).rows[0]?.status;
}

try {
  await db.connect();
  await db.query("DELETE FROM game_sessions WHERE status IN ('DRAFT','WAITING','ACTIVE','PAUSED')");
  const organizer = await request("/admin/login", { code: "create" });
  created.push(organizer.sessionId);
  assert.equal((await request("/admin/login", { code: organizer.token })).role, "ORGANIZER");
  const organizerSocket = await connect(organizer.token);
  const staff = await request("/admin/login", { code: organizer.snapshot.codes.staff.BANK });
  const staffSocket = await connect(staff.token);

  organizerSocket.disconnect();
  await waitFor(async () => Number((await db.query("SELECT count(*)::int AS count FROM admin_presences WHERE session_id = $1", [organizer.sessionId])).rows[0].count) === 1, "Organizer presence did not leave");
  await db.query("UPDATE game_sessions SET last_admin_seen_at = (now() at time zone 'UTC') - interval '45 seconds' WHERE id = $1", [organizer.sessionId]);
  await new Promise((resolve) => setTimeout(resolve, 6200));
  assert.equal(await status(organizer.sessionId), "WAITING", "Remaining staff admin must keep the session open");

  staffSocket.disconnect();
  await waitFor(async () => Number((await db.query("SELECT count(*)::int AS count FROM admin_presences WHERE session_id = $1", [organizer.sessionId])).rows[0].count) === 0, "Staff presence did not leave");
  await db.query("UPDATE game_sessions SET last_admin_seen_at = (now() at time zone 'UTC') - interval '45 seconds' WHERE id = $1", [organizer.sessionId]);
  await new Promise((resolve) => setTimeout(resolve, 6200));
  assert.equal(await status(organizer.sessionId), "WAITING", "Session must remain open after the last admin leaves");
  assert.equal((await request("/admin/login", { code: organizer.token })).role, "ORGANIZER");

  await db.query("DELETE FROM game_sessions WHERE id = $1", [organizer.sessionId]);
  const waiting = await request("/admin/login", { code: "create" });
  created.push(waiting.sessionId);
  const row = (await db.query("SELECT last_admin_seen_at FROM game_sessions WHERE id = $1", [waiting.sessionId])).rows[0];
  assert.equal(row.last_admin_seen_at, null, "Presence should begin when an admin opens a panel");
  await new Promise((resolve) => setTimeout(resolve, 6200));
  assert.equal(await status(waiting.sessionId), "WAITING", "New session must allow organizer to enter later");
  console.log("Admin presence: the match stays open after all admins leave; organizer re-entry and new session work.");
} finally {
  for (const socket of sockets) socket.disconnect();
  if (created.length) await db.query("DELETE FROM game_sessions WHERE id = ANY($1::uuid[])", [created]);
  await db.end();
}
