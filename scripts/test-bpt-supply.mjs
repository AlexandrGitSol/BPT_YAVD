import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";
import pg from "pg";

const base = "http://127.0.0.1:3101";
const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
const sockets = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function request(path, { method = "GET", token, body, status } = {}) {
  const response = await fetch(base + "/api" + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  assert.equal(response.status, status ?? (method === "POST" ? 201 : 200), `${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
async function waitFor(check) {
  for (let i = 0; i < 100; i++) { if (await check()) return; await sleep(100); }
  throw new Error("Timed out waiting for supply accounting");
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
  const codes = organizer.snapshot.codes;
  for (const station of organizer.snapshot.stations) if (!["ATM", "CONSTRUCTION", "PATENT_OFFICE"].includes(station.type)) await request(`/admin/stations/${station.type}`, { method: "PATCH", token: admin, body: { enabled: false } });
  const staff = {};
  for (const type of ["ATM", "CONSTRUCTION", "PATENT_OFFICE"]) {
    staff[type] = await request("/admin/login", { method: "POST", body: { code: codes.staff[type] } });
    await connect(staff[type].token);
  }
  const players = [];
  for (let i = 0; i < 4; i++) players.push(await request("/lobby/join", { method: "POST", body: { code: codes.player, deviceId: randomUUID() } }));
  const alphaId = (await request("/lobby/teams", { method: "POST", token: players[0].token, body: { name: "Поставка Альфа", color: "#40a89c", avatar: 0, playerName: "А" } })).teamId;
  await request(`/lobby/teams/${alphaId}/join`, { method: "POST", token: players[1].token, body: { playerName: "Б" } });
  const betaId = (await request("/lobby/teams", { method: "POST", token: players[2].token, body: { name: "Поставка Бета", color: "#e13363", avatar: 0, playerName: "В" } })).teamId;
  await request(`/lobby/teams/${betaId}/join`, { method: "POST", token: players[3].token, body: { playerName: "Г" } });
  await waitFor(async () => (await request("/auth/me", { token: admin })).stations.filter((item) => item.enabled).every((item) => item.ready));
  await request("/admin/start", { method: "POST", token: admin });
  const catalog = await request("/market/catalog", { token: players[0].token });
  async function build(teamId, code, quantity = 1) {
    const item = catalog.find((row) => row.code === code);
    await request("/construction/purchases", { method: "POST", token: staff.CONSTRUCTION.token, body: { teamId, objectTypeId: item.id, quantity, unitPrice: item.currentPrice, idempotencyKey: randomUUID() } });
  }
  await build(alphaId, "HOUSE", 3);
  await build(alphaId, "CAFE");
  await build(alphaId, "PARK");
  await build(alphaId, "SAWMILL");
  await build(betaId, "FOOD_PLANT");
  await build(betaId, "CAFE");
  const alphaAssets = (await request("/auth/me", { token: players[0].token })).assets;
  const betaAssets = (await request("/auth/me", { token: players[2].token })).assets;
  const house = alphaAssets.find((item) => item.code === "HOUSE");
  const cafe = alphaAssets.find((item) => item.code === "CAFE");
  const sawmill = alphaAssets.find((item) => item.code === "SAWMILL");
  const food = betaAssets.find((item) => item.code === "FOOD_PLANT");
  const supply = (sourceAssetId, targetAssetId, targetUnitIndex, duration, pricePerCycle = 0, idempotencyKey = randomUUID()) => ({ sourceAssetId, targetAssetId, targetUnitIndex, duration, pricePerCycle, idempotencyKey });
  const first = supply(sawmill.id, house.id, 1, 2);
  await request("/supply/agreements", { method: "POST", token: players[0].token, body: first });
  await request("/supply/agreements", { method: "POST", token: players[0].token, body: first });
  await request("/supply/agreements", { method: "POST", token: players[0].token, body: supply(sawmill.id, house.id, 2, 2) });
  await request("/supply/agreements", { method: "POST", token: players[0].token, body: supply(sawmill.id, house.id, 3, 2), status: 409 });
  await request("/supply/agreements", { method: "POST", token: players[0].token, body: supply(food.id, cafe.id, 1, 1, 300), status: 409 });
  assert.equal((await request("/supply", { token: players[0].token })).agreements.length, 2);
  await db.query("UPDATE game_sessions SET starts_at = $2::timestamp WHERE id = $1", [sessionId, new Date(Date.now() - 610000).toISOString()]);
  await waitFor(async () => (await request("/auth/me", { token: players[0].token })).matchPhase === "NEGOTIATION");
  await waitFor(async () => (await request("/auth/me", { token: players[0].token })).teams.find((team) => team.id === alphaId).balance === 9900);
  assert.equal((await request("/auth/me", { token: players[2].token })).teams.find((team) => team.id === betaId).balance, 4000);
  await request("/supply/agreements", { method: "POST", token: players[0].token, body: supply(food.id, house.id, 1, 1, 300), status: 400 });
  const proposed = await request("/supply/agreements", { method: "POST", token: players[0].token, body: supply(food.id, cafe.id, 1, 3, 300) });
  const contract = proposed.agreements.find((item) => item.sourceAssetId === food.id);
  assert.equal(contract.startsQuarter, null);
  const supplierView = await request("/supply", { token: players[2].token });
  assert.equal(supplierView.agreements.find((item) => item.id === contract.id).targetCode, "CAFE");
  await request(`/supply/agreements/${contract.id}/accept`, { method: "POST", token: players[0].token, status: 403 });
  const accepted = await request(`/supply/agreements/${contract.id}/accept`, { method: "POST", token: players[2].token });
  assert.equal(accepted.agreements.find((item) => item.id === contract.id).startsQuarter, 3);
  await db.query("UPDATE game_sessions SET starts_at = $2::timestamp WHERE id = $1", [sessionId, new Date(Date.now() - 790000).toISOString()]);
  await waitFor(async () => (await db.query("SELECT amount_signed FROM ledger_entries WHERE session_id=$1 AND operation_type='SUPPLY_PAYMENT'", [sessionId])).rows.length === 2);
  const transfer = await db.query("SELECT team_id, amount_signed FROM ledger_entries WHERE session_id=$1 AND operation_type='SUPPLY_PAYMENT' ORDER BY amount_signed", [sessionId]);
  assert.deepEqual(transfer.rows.map((row) => [row.team_id, row.amount_signed]), [[alphaId, -300], [betaId, 300]]);
  const liveAlpha = await request("/auth/me", { token: players[0].token });
  assert.equal(liveAlpha.incomePreview, 10900);
  assert.equal(liveAlpha.teams.find((team) => team.id === alphaId).balance, 9600);
  const ownAgreement = (await request("/supply", { token: players[0].token })).agreements.find((item) => item.sourceAssetId === sawmill.id && item.targetUnitIndex === 1);
  const ownCancelled = await request(`/supply/agreements/${ownAgreement.id}/cancel`, { method: "POST", token: players[0].token });
  assert.equal(ownCancelled.agreements.find((item) => item.id === ownAgreement.id).cancellationPenalty, 0);
  assert.equal((await request("/auth/me", { token: players[0].token })).teams.find((team) => team.id === alphaId).balance, 9600);
  await db.query("UPDATE teams SET electronic_balance = 1999 WHERE id = $1", [betaId]);
  await request(`/supply/agreements/${contract.id}/cancel`, { method: "POST", token: players[2].token, status: 409 });
  assert.equal((await request("/supply", { token: players[0].token })).agreements.find((item) => item.id === contract.id).cancelled, false);
  await db.query("UPDATE teams SET electronic_balance = 4300 WHERE id = $1", [betaId]);
  const cancelled = await request(`/supply/agreements/${contract.id}/cancel`, { method: "POST", token: players[2].token });
  assert.equal(cancelled.agreements.find((item) => item.id === contract.id).cancellationPenalty, 2000);
  assert.equal(cancelled.agreements.find((item) => item.id === contract.id).cancelledByTeamId, betaId);
  assert.equal((await request("/supply", { token: players[0].token })).agreements.find((item) => item.id === contract.id).cancelledByTeamId, betaId);
  const penaltyLedger = await db.query("SELECT team_id, amount_signed FROM ledger_entries WHERE session_id=$1 AND operation_type='SUPPLY_EARLY_TERMINATION' ORDER BY amount_signed", [sessionId]);
  assert.deepEqual(penaltyLedger.rows.map((row) => [row.team_id, row.amount_signed]), [[betaId, -2000], [alphaId, 2000]]);
  assert.equal((await request("/auth/me", { token: players[0].token })).teams.find((team) => team.id === alphaId).balance, 11600);
  assert.equal((await request("/auth/me", { token: players[2].token })).teams.find((team) => team.id === betaId).balance, 2300);
  await request(`/supply/agreements/${contract.id}/cancel`, { method: "POST", token: players[2].token });
  assert.equal((await db.query("SELECT count(*)::int AS total FROM ledger_entries WHERE session_id=$1 AND operation_type='SUPPLY_EARLY_TERMINATION'", [sessionId])).rows[0].total, 2);
  await db.query("UPDATE game_sessions SET starts_at = $2::timestamp WHERE id = $1", [sessionId, new Date(Date.now() - 1090000).toISOString()]);
  await waitFor(async () => (await db.query("SELECT amount_signed FROM ledger_entries WHERE session_id=$1 AND team_id=$2 AND operation_type='BUILDING_INCOME'", [sessionId, alphaId])).rows.length === 2);
  const income = await db.query("SELECT amount_signed FROM ledger_entries WHERE session_id=$1 AND team_id=$2 AND operation_type='BUILDING_INCOME' ORDER BY amount_signed", [sessionId, alphaId]);
  assert.deepEqual(income.rows.map((row) => row.amount_signed), [9900, 10900]);
  assert.equal((await db.query("SELECT count(*)::int AS total FROM ledger_entries WHERE session_id=$1 AND operation_type='SUPPLY_PAYMENT'", [sessionId])).rows[0].total, 2);
  await db.query("UPDATE game_sessions SET starts_at = $2::timestamp WHERE id = $1", [sessionId, new Date(Date.now() - 1450000).toISOString()]);
  await waitFor(async () => (await request("/auth/me", { token: players[2].token })).matchPhase === "NEGOTIATION");
  const factoryOffer = await request("/supply/agreements", { method: "POST", token: players[2].token, body: supply(food.id, cafe.id, 1, 1, 250) });
  assert.equal(factoryOffer.assets.find((item) => item.id === cafe.id).teamId, alphaId);
  const offered = factoryOffer.agreements.find((item) => item.sourceAssetId === food.id && item.proposedQuarter === 4 && item.startsQuarter === null);
  assert.equal(offered.proposedByTeamId, betaId);
  assert.equal(offered.recipientTeamId, alphaId);
  await request(`/supply/agreements/${offered.id}/accept`, { method: "POST", token: players[2].token, status: 403 });
  const factoryAccepted = await request(`/supply/agreements/${offered.id}/accept`, { method: "POST", token: players[0].token });
  assert.equal(factoryAccepted.agreements.find((item) => item.id === offered.id).startsQuarter, 5);
  assert.ok(factoryAccepted.reservations.some((item) => item.targetAssetId === cafe.id && item.targetUnitIndex === 1 && item.startsQuarter === 5));
  await request("/admin/finish", { method: "POST", token: admin });
  console.log("Supply scenario passed: own 2-slot limit, park cap, proposals in both directions, next-cycle +50%, payment once, early cancellation penalty and notice data, idempotent ledger");
} finally {
  for (const socket of sockets) socket.disconnect();
  await db.end();
}
