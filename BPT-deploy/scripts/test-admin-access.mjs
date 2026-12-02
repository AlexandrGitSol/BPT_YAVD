import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const base = "http://127.0.0.1:3101/api";

async function request(path, { method = "GET", token, body, status } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  assert.equal(response.status, status ?? (method === "POST" ? 201 : 200), `${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}

const primary = await request("/admin/login", { method: "POST", body: { code: "create" } });
const code = primary.snapshot.codes.organizer;
assert.match(code, /^[A-Z0-9]{10}$/);
assert.equal(primary.snapshot.teams.length, 0);
assert.equal(primary.snapshot.stations.filter((station) => station.ready).length, 0);

const additional = [];
for (let index = 0; index < 4; index++) {
  const login = await request("/admin/login", { method: "POST", body: { code: index % 2 ? code.toLowerCase() : code } });
  assert.equal(login.role, "ORGANIZER");
  assert.equal(login.sessionId, primary.sessionId);
  assert.equal(login.snapshot.codes.organizer, code);
  assert.ok(login.token !== primary.token);
  assert.ok(!additional.some((entry) => entry.token === login.token));
  additional.push(login);
}
const resumed = await request("/admin/login", { method: "POST", body: { code: additional[0].token } });
assert.equal(resumed.sessionId, primary.sessionId);

const started = await request("/admin/start", { method: "POST", token: additional[1].token });
assert.equal(started.status, "ACTIVE");
assert.equal(started.teams.length, 0);
assert.equal((await request("/auth/me", { token: primary.token })).status, "ACTIVE");
const lateStaff = await request("/admin/login", { method: "POST", body: { code: primary.snapshot.codes.staff.BANK } });
assert.equal(lateStaff.role, "STAFF");

const firstPlayer = await request("/lobby/join", { method: "POST", body: { code: primary.snapshot.codes.player, deviceId: randomUUID() } });
const createdTeam = await request("/lobby/teams", { method: "POST", token: firstPlayer.token, body: { name: "Поздняя команда", color: "#40a89c", avatar: 0, playerName: "Первый" } });
assert.equal(createdTeam.teams.length, 1);
const secondPlayer = await request("/lobby/join", { method: "POST", body: { code: primary.snapshot.codes.player, deviceId: randomUUID() } });
await request(`/lobby/teams/${createdTeam.teams[0].id}/join`, { method: "POST", token: secondPlayer.token, body: { playerName: "Второй" } });
assert.equal((await request("/auth/me", { token: additional[0].token })).teams[0].members, 2);

await request("/admin/pause", { method: "POST", token: additional[2].token });
assert.equal((await request("/auth/me", { token: additional[3].token })).status, "PAUSED");
await request("/admin/finish", { method: "POST", token: primary.token });
await request("/admin/login", { method: "POST", body: { code }, status: 401 });
await request("/admin/login", { method: "POST", body: { code: additional[0].token }, status: 401 });

console.log("Admin access: unlimited code reuse, empty lobby start, and late players passed");
