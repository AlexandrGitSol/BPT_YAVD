import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";
import pg from "pg";

const base = "http://127.0.0.1:3101";
const sockets = [];
const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });

async function request(path, { method = "GET", token, body, status } = {}) {
  const response = await fetch(`${base}/api${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  assert.equal(response.status, status ?? (method === "POST" ? 201 : 200), `${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
async function waitFor(check) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for cycle settlement");
}
async function connect(token) {
  const socket = io(base, { auth: { token }, transports: ["websocket"], reconnection: false });
  sockets.push(socket);
  await new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); });
}

try {
  await db.connect();
  const organizer = await request("/admin/login", { method: "POST", body: { code: "create" } });
  const admin = organizer.token;
  const sessionId = organizer.sessionId;
  await request("/admin/settings", { method: "PATCH", token: admin, body: { totalQuarters: 6, quarterDurationMin: 5 }, status: 400 });
  const sevenCycles = await request("/admin/settings", { method: "PATCH", token: admin, body: { totalQuarters: 7, quarterDurationMin: 5 } });
  assert.equal(sevenCycles.totalQuarters, 7);
  assert.deepEqual(sevenCycles.negotiationAfterCycles, [2, 4, 6]);
  await request("/admin/settings", { method: "PATCH", token: admin, body: { totalQuarters: 10, quarterDurationMin: 5 } });
  const withoutNegotiations = await request("/admin/timeline", { method: "PATCH", token: admin, body: { negotiationAfterCycles: [], scheduledEvents: [] } });
  assert.deepEqual(withoutNegotiations.negotiationAfterCycles, []);
  const fourNegotiations = await request("/admin/timeline", { method: "PATCH", token: admin, body: { negotiationAfterCycles: [1, 2, 3, 4], scheduledEvents: [] } });
  assert.deepEqual(fourNegotiations.negotiationAfterCycles, [1, 2, 3, 4]);
  const timeline = await request("/admin/timeline", { method: "PATCH", token: admin, body: { negotiationAfterCycles: [2, 4, 7], scheduledEvents: [{ cycle: 3, code: "INFORMATION_OUTAGE" }] } });
  assert.deepEqual(timeline.negotiationAfterCycles, [2, 4, 7]);
  assert.deepEqual(timeline.scheduledEvents, [{ cycle: 3, code: "INFORMATION_OUTAGE" }]);
  await request("/admin/timeline", { method: "PATCH", token: admin, body: { negotiationAfterCycles: [2, 2, 7], scheduledEvents: [] }, status: 400 });
  const codes = organizer.snapshot.codes;
  const projectorToken = (await request("/projector/login", { method: "POST", body: { code: codes.projector } })).token;
  const waitingProjector = await request("/projector/state", { token: projectorToken });
  assert.equal(waitingProjector.screen, "lobby");
  assert.equal(waitingProjector.playerJoinCode, codes.player);
  assert.deepEqual(waitingProjector.screens.map((screen) => screen.key), ["lobby"]);
  const catalogBefore = await request("/projector/data", { token: projectorToken });
  assert.equal(catalogBefore.sectors.length, 3);
  for (const station of organizer.snapshot.stations) {
    if (!["ATM", "CONSTRUCTION", "PATENT_OFFICE"].includes(station.type)) await request(`/admin/stations/${station.type}`, { method: "PATCH", token: admin, body: { enabled: false } });
  }
  const staff = {};
  for (const type of ["ATM", "CONSTRUCTION", "PATENT_OFFICE"]) {
    staff[type] = await request("/admin/login", { method: "POST", body: { code: codes.staff[type] } });
    await connect(staff[type].token);
  }
  const players = [];
  for (let index = 0; index < 4; index++) players.push(await request("/lobby/join", { method: "POST", body: { code: codes.player, deviceId: randomUUID() } }));
  await request("/admin/timeline", { method: "PATCH", token: players[0].token, body: { negotiationAfterCycles: [2, 4, 6], scheduledEvents: [] }, status: 403 });
  const alpha = await request("/lobby/teams", { method: "POST", token: players[0].token, body: { name: "Альфа БПТ", color: "#087cff", avatar: 1, playerName: "Алиса" } });
  const alphaId = alpha.teamId;
  await request(`/lobby/teams/${alphaId}/join`, { method: "POST", token: players[1].token, body: { playerName: "Борис" } });
  const beta = await request("/lobby/teams", { method: "POST", token: players[2].token, body: { name: "Бета БПТ", color: "#00aa66", avatar: 2, playerName: "Вера" } });
  const betaId = beta.teamId;
  await request(`/lobby/teams/${betaId}/join`, { method: "POST", token: players[3].token, body: { playerName: "Глеб" } });
  const populatedLobby = await request("/projector/state", { token: projectorToken });
  assert.deepEqual(populatedLobby.lobbyTeams.map((team) => [team.name, team.members.length]), [["Альфа БПТ", 2], ["Бета БПТ", 2]]);
  await waitFor(async () => (await request("/auth/me", { token: admin })).stations.filter((item) => item.enabled).every((item) => item.ready));
  const started = await request("/admin/start", { method: "POST", token: admin });
  const startedProjector = await request("/projector/state", { token: projectorToken });
  assert.equal(startedProjector.screen, "overview");
  assert.equal(startedProjector.playerJoinCode, null);
  assert.ok(!startedProjector.screens.some((screen) => screen.key === "lobby"));
  await request("/admin/pause", { method: "POST", token: players[0].token, status: 403 });
  const paused = await request("/admin/pause", { method: "POST", token: admin });
  assert.equal(paused.status, "PAUSED");
  assert.equal(paused.matchPhase, "PAUSED");
  assert.ok(paused.pausedAt);
  assert.equal((await request("/projector/state", { token: projectorToken })).pausedAt, paused.pausedAt);
  assert.equal((await request("/projector/login", { method: "POST", body: { code: codes.projector } })).token, projectorToken);
  await request("/admin/pause", { method: "POST", token: admin, status: 409 });
  await request("/atm/transactions", { method: "POST", token: staff.ATM.token, body: { teamId: alphaId, type: "deposit", amount: 500, idempotencyKey: randomUUID() }, status: 409 });
  await db.query("UPDATE game_sessions SET starts_at = starts_at - INTERVAL '12 minutes', paused_at = paused_at - INTERVAL '12 minutes' WHERE id = $1", [sessionId]);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal((await request("/auth/me", { token: players[0].token })).status, "PAUSED");
  assert.equal((await db.query("SELECT current_quarter FROM game_sessions WHERE id = $1", [sessionId])).rows[0].current_quarter, 1);
  assert.equal((await db.query("SELECT COUNT(*)::int AS count FROM quarter_runs WHERE session_id = $1 AND status = 'COMMITTED'", [sessionId])).rows[0].count, 0);
  const resumed = await request("/admin/resume", { method: "POST", token: admin });
  assert.equal(resumed.status, "ACTIVE");
  assert.equal(resumed.pausedAt, null);
  assert.ok(Math.abs(new Date(resumed.startsAt).getTime() - new Date(started.startsAt).getTime()) < 10000);
  await request("/admin/resume", { method: "POST", token: admin, status: 409 });
  await request("/admin/timeline", { method: "PATCH", token: admin, body: { negotiationAfterCycles: [2, 4, 6], scheduledEvents: [] }, status: 409 });
  const catalog = await request("/market/catalog", { token: players[0].token });
  assert.equal(catalog.length, 15);
  const house = catalog.find((item) => item.code === "HOUSE");
  assert.deepEqual([house.currentPrice, house.incomePerCycle, house.lotLimit], [5000, 1300, 3]);
  const deposit = { teamId: alphaId, type: "deposit", amount: 5000, idempotencyKey: randomUUID() };
  await request("/atm/transactions", { method: "POST", token: staff.ATM.token, body: deposit });
  const purchase = { objectTypeId: house.id, quantity: 1, idempotencyKey: randomUUID() };
  const bought = await request("/market/purchases", { method: "POST", token: players[0].token, body: purchase });
  assert.equal(bought.assets[0].firstProductionQuarter, 2);
  assert.equal(bought.teams.find((team) => team.id === alphaId).balance, 0);
  await request("/market/purchases", { method: "POST", token: players[0].token, body: purchase });
  assert.equal((await request("/market/catalog", { token: players[0].token })).find((item) => item.code === "HOUSE").currentPrice, 5000);
  const workshop = catalog.find((item) => item.code === "WORKSHOP");
  const customPurchase = { teamId: betaId, objectTypeId: workshop.id, quantity: 1, unitPrice: 6123, idempotencyKey: randomUUID() };
  await request("/construction/purchases", { method: "POST", token: staff.CONSTRUCTION.token, body: { ...customPurchase, unitPrice: 0 }, status: 400 });
  await request("/construction/purchases", { method: "POST", token: staff.CONSTRUCTION.token, body: customPurchase });
  await request("/construction/purchases", { method: "POST", token: staff.CONSTRUCTION.token, body: customPurchase });
  const priced = await db.query("SELECT unit_price, total_price FROM owned_objects WHERE session_id=$1 AND team_id=$2 AND object_type_id=$3", [sessionId, betaId, workshop.id]);
  assert.deepEqual(priced.rows.map((row) => [row.unit_price, row.total_price]), [[6123, 6123]]);
  assert.equal((await request("/construction/catalog", { token: staff.CONSTRUCTION.token })).find((item) => item.code === "WORKSHOP").currentPrice, 6000);
  const sale = { teamId: betaId, objectTypeId: workshop.id, quantity: 1, unitPrice: 3500, idempotencyKey: randomUUID() };
  await request("/construction/sales", { method: "POST", token: staff.CONSTRUCTION.token, body: { ...sale, quantity: 2 }, status: 409 });
  await request("/construction/sales", { method: "POST", token: players[2].token, body: sale, status: 403 });
  const afterSale = await request("/construction/sales", { method: "POST", token: staff.CONSTRUCTION.token, body: sale });
  assert.equal(afterSale.teams.find((team) => team.id === betaId).balance, 0);
  assert.equal(afterSale.teams.find((team) => team.id === betaId).buildings.WORKSHOP ?? 0, 0);
  await request("/construction/sales", { method: "POST", token: staff.CONSTRUCTION.token, body: sale });
  await request("/construction/sales", { method: "POST", token: staff.CONSTRUCTION.token, body: { ...sale, unitPrice: 3501 }, status: 409 });
  assert.equal((await db.query("SELECT COUNT(*)::int AS count FROM construction_sales WHERE session_id=$1 AND team_id=$2", [sessionId, betaId])).rows[0].count, 1);
  assert.equal((await request("/construction/catalog", { token: staff.CONSTRUCTION.token })).find((item) => item.code === "WORKSHOP").builtCount, 0);
  await request("/construction/purchases", { method: "POST", token: staff.CONSTRUCTION.token, body: { ...customPurchase, idempotencyKey: randomUUID() } });
  const park = catalog.find((item) => item.code === "PARK");
  await request("/construction/purchases", { method: "POST", token: staff.CONSTRUCTION.token, body: { teamId: betaId, objectTypeId: park.id, quantity: 2, unitPrice: 3000, idempotencyKey: randomUUID() } });
  await request("/construction/sales", { method: "POST", token: staff.CONSTRUCTION.token, body: { teamId: betaId, objectTypeId: park.id, quantity: 1, unitPrice: 1500, idempotencyKey: randomUUID() } });
  const remainingPark = await db.query("SELECT quantity, total_price FROM owned_objects WHERE session_id=$1 AND team_id=$2 AND object_type_id=$3", [sessionId, betaId, park.id]);
  assert.deepEqual(remainingPark.rows.map((row) => [row.quantity, row.total_price]), [[1, 3000]]);
  await request("/construction/sales", { method: "POST", token: staff.CONSTRUCTION.token, body: { teamId: betaId, objectTypeId: park.id, quantity: 1, unitPrice: 1500, idempotencyKey: randomUUID() } });
  const assets = await request(`/science/team-assets/${alphaId}`, { token: staff.PATENT_OFFICE.token });
  assert.equal(assets.length, 1);
  assert.deepEqual([assets[0].code, assets[0].category, assets[0].quantity, assets[0].builtInQuarter, assets[0].incomePerCycle, assets[0].listedIncome], ["HOUSE", "Услуги", 1, 1, 1300, 1500]);
  await request("/science/patents", { method: "POST", token: staff.PATENT_OFFICE.token, body: { teamId: alphaId, ownedObjectId: assets[0].id, name: "Слишком слабый", duration: 2, coefficient: 0.99, idempotencyKey: randomUUID() }, status: 400 });
  await request("/science/patents", { method: "POST", token: staff.PATENT_OFFICE.token, body: { teamId: alphaId, ownedObjectId: assets[0].id, name: "Слишком сильный", duration: 2, coefficient: 2.01, idempotencyKey: randomUUID() }, status: 400 });
  const registered = await request("/science/patents", { method: "POST", token: staff.PATENT_OFFICE.token, body: { teamId: alphaId, ownedObjectId: assets[0].id, name: "Тёплый дом", duration: 2, coefficient: 1.376, idempotencyKey: randomUUID() } });
  assert.equal(registered[0].coefficient, 1.38);
  await request("/construction/sales", { method: "POST", token: staff.CONSTRUCTION.token, body: { teamId: alphaId, objectTypeId: house.id, quantity: 1, unitPrice: 3000, idempotencyKey: randomUUID() }, status: 409 });
  await request("/science/patents", { method: "POST", token: staff.PATENT_OFFICE.token, body: { teamId: alphaId, ownedObjectId: assets[0].id, name: "Второй на том же здании", duration: 2, coefficient: 1.5, idempotencyKey: randomUUID() }, status: 409 });
  await request("/market/purchases", { method: "POST", token: players[0].token, body: { objectTypeId: house.id, quantity: 3, idempotencyKey: randomUUID() }, status: 409 });
  await assert.rejects(() => db.query("INSERT INTO owned_objects (id, session_id, team_id, object_type_id, quantity, built_in_quarter, first_production_quarter) VALUES ($1,$2,$3,$4,4,1,2)", [randomUUID(), sessionId, alphaId, house.id]), /lot limit/i);
  await db.query("UPDATE game_sessions SET starts_at = $2::timestamp WHERE id = $1", [sessionId, new Date(Date.now() - 690000).toISOString()]);
  await waitFor(async () => (await request("/auth/me", { token: players[0].token })).currentQuarter === 3);
  const negotiation = await request("/auth/me", { token: players[0].token });
  assert.equal(negotiation.matchPhase, "NEGOTIATION");
  const negotiatingPause = await request("/admin/pause", { method: "POST", token: admin });
  assert.equal(negotiatingPause.matchPhase, "PAUSED");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const negotiatingResume = await request("/admin/resume", { method: "POST", token: admin });
  assert.equal(negotiatingResume.matchPhase, "NEGOTIATION");
  assert.ok(new Date(negotiatingResume.startsAt).getTime() > new Date(negotiation.startsAt).getTime());
  assert.equal(negotiation.teams.find((team) => team.id === alphaId).balance, 1870);
  await request("/market/purchases", { method: "POST", token: players[0].token, body: { objectTypeId: house.id, quantity: 1, idempotencyKey: randomUUID() }, status: 409 });
  await request("/atm/transactions", { method: "POST", token: staff.ATM.token, body: { ...deposit, idempotencyKey: randomUUID() }, status: 409 });
  await request("/science/patents", { method: "POST", token: staff.PATENT_OFFICE.token, body: { teamId: alphaId, ownedObjectId: assets[0].id, name: "Второй патент", duration: 2, coefficient: 1.5, idempotencyKey: randomUUID() }, status: 409 });
  await request("/construction/sales", { method: "POST", token: staff.CONSTRUCTION.token, body: { teamId: betaId, objectTypeId: workshop.id, quantity: 1, unitPrice: 3500, idempotencyKey: randomUUID() }, status: 409 });
  const ledger = await db.query("SELECT amount_signed FROM ledger_entries WHERE session_id=$1 AND team_id=$2 AND operation_type='BUILDING_INCOME' ORDER BY created_at", [sessionId, alphaId]);
  assert.deepEqual(ledger.rows.map((row) => row.amount_signed), [1870]);
  await new Promise((resolve) => setTimeout(resolve, 1300));
  const ledgerStillPaused = await db.query("SELECT amount_signed FROM ledger_entries WHERE session_id=$1 AND team_id=$2 AND operation_type='BUILDING_INCOME'", [sessionId, alphaId]);
  assert.deepEqual(ledgerStillPaused.rows.map((row) => row.amount_signed), [1870]);
  const projection = await request("/projector/data", { token: projectorToken });
  assert.equal(projection.sectors.length, 3);
  assert.equal(projection.history.find((item) => item.quarter === 2).teams[alphaId], 1870);
  assert.equal((await request("/admin/pause", { method: "POST", token: admin })).status, "PAUSED");
  const final = await request("/admin/finish", { method: "POST", token: admin });
  assert.equal(final.status, "FINISHED");
  assert.equal(final.pausedAt, null);
  assert.equal(final.results.find((item) => item.teamId === alphaId).score, 5000);
  assert.equal(final.results.find((item) => item.teamId === betaId).score, 6123);
  assert.ok(final.resultHistory.some((item) => item.phase === "QUARTER" && item.quarter === 2));
  const finalProjection = await request("/projector/data", { token: projectorToken });
  assert.equal(finalProjection.results.find((item) => item.teamId === alphaId).score, 5000);
  assert.ok((await request("/projector/state", { token: projectorToken })).screens.some((item) => item.key === "results"));
  assert.equal((await request("/projector/login", { method: "POST", body: { code: codes.projector } })).token, projectorToken);
  const ruleVersions = await db.query("SELECT DISTINCT rule_version FROM match_score_snapshots WHERE session_id=$1", [sessionId]);
  assert.deepEqual(ruleVersions.rows.map((row) => row.rule_version), [2]);
  console.log("BPT scenario passed: lobby, 15 buildings, lot guard, next-cycle income, patent, negotiation lock, saved final score and projector results");
} finally {
  for (const socket of sockets) socket.disconnect();
  await db.end();
}
