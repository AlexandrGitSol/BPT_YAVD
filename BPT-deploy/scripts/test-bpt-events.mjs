import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const base = "http://127.0.0.1:3101/api";
const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });

async function request(path, { method = "GET", token, body, status } = {}) {
  const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  assert.equal(response.status, status ?? (method === "POST" ? 201 : 200), `${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
async function waitFor(check) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Event settlement timed out");
}
async function jump(sessionId, minutes, admin, cycle, phase = "CYCLE") {
  await db.query("UPDATE game_sessions SET starts_at=$2::timestamp WHERE id=$1", [sessionId, new Date(Date.now() - minutes * 60000 - 1500).toISOString()]);
  let observed;
  await waitFor(async () => {
    observed = await request("/auth/me", { token: admin });
    return observed.currentQuarter === cycle && observed.matchPhase === phase;
  }).catch((error) => { throw new Error(`${error.message}: expected ${cycle}/${phase}, got ${observed?.currentQuarter}/${observed?.matchPhase}`); });
}

await db.connect();
let admin;
try {
  const organizer = await request("/admin/login", { method: "POST", body: { code: "create" } });
  admin = organizer.token;
  const sessionId = organizer.sessionId;
  const codes = organizer.snapshot.codes;
  await request("/admin/timeline", { method: "PATCH", token: admin, body: { negotiationAfterCycles: [5], scheduledEvents: [
    { cycle: 1, code: "CITY_GRANT" },
    { cycle: 2, code: "DEVELOPMENT_PROGRAM" },
    { cycle: 3, code: "CITY_PROJECT", targetAmount: 2000 },
    { cycle: 4, code: "PERMIT_AUCTION" },
    { cycle: 5, code: "INFORMATION_OUTAGE" },
    { cycle: 6, code: "CONTRACT_RESET" },
  ] } });
  await request("/admin/timeline", { method: "PATCH", token: admin, body: { negotiationAfterCycles: [5], scheduledEvents: [{ cycle: 3, code: "CITY_PROJECT" }] }, status: 400 });
  const players = [];
  for (let index = 0; index < 4; index++) players.push(await request("/lobby/join", { method: "POST", body: { code: codes.player, deviceId: randomUUID() } }));
  const alpha = await request("/lobby/teams", { method: "POST", token: players[0].token, body: { name: "События Альфа", color: "#40a89c", avatar: 1, playerName: "А" } });
  const beta = await request("/lobby/teams", { method: "POST", token: players[2].token, body: { name: "События Бета", color: "#5577bb", avatar: 2, playerName: "Б" } });
  await request(`/lobby/teams/${alpha.teamId}/join`, { method: "POST", token: players[1].token, body: { playerName: "А2" } });
  await request(`/lobby/teams/${beta.teamId}/join`, { method: "POST", token: players[3].token, body: { playerName: "Б2" } });
  await db.query("UPDATE station_readiness SET ready=true WHERE session_id=$1 AND enabled=true", [sessionId]);
  await db.query("UPDATE teams SET electronic_balance=20000 WHERE session_id=$1", [sessionId]);
  const started = await request("/admin/start", { method: "POST", token: admin });
  assert.equal(started.gameEvents[0].code, "CITY_GRANT");
  assert.ok(started.gameEvents[0].startedAt);
  assert.equal((await request("/admin/projector/state", { token: admin })).spotlight?.code, "CITY_GRANT");
  await db.query("UPDATE game_events SET started_at=now()-interval '13 seconds', settled_at=now()-interval '13 seconds' WHERE session_id=$1 AND code='CITY_GRANT'", [sessionId]);
  assert.equal((await request("/admin/projector/state", { token: admin })).spotlight?.phase, "result");
  await db.query("UPDATE game_events SET started_at=now()-interval '2 minutes', settled_at=now()-interval '2 minutes' WHERE session_id=$1 AND code='CITY_GRANT'", [sessionId]);
  assert.deepEqual(started.teams.map((team) => team.balance), [21500, 21500]);
  assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM ledger_entries WHERE session_id=$1 AND operation_type='EVENT_GRANT'", [sessionId])).rows[0].n, 2);
  await jump(sessionId, 5, admin, 2);
  await db.query("UPDATE game_events SET started_at=now()-interval '2 minutes' WHERE session_id=$1 AND code='DEVELOPMENT_PROGRAM'", [sessionId]);
  await jump(sessionId, 10, admin, 3);
  assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM ledger_entries WHERE session_id=$1 AND operation_type='EVENT_DEVELOPMENT'", [sessionId])).rows[0].n, 2);
  let state = await request("/auth/me", { token: players[0].token });
  const project = state.gameEvents.find((event) => event.code === "CITY_PROJECT");
  assert.equal((await request("/admin/projector/state", { token: admin })).spotlight?.code, "CITY_PROJECT");
  await request(`/events/${project.id}/contribute`, { method: "POST", token: players[0].token, body: { amount: 1500 } });
  await request(`/events/${project.id}/contribute`, { method: "POST", token: players[2].token, body: { amount: 1500 } });
  assert.equal((await request("/admin/projector/state", { token: admin })).spotlight?.totalAmount, 3000);
  await db.query("UPDATE game_events SET started_at=now()-interval '2 minutes' WHERE session_id=$1 AND code='CITY_PROJECT'", [sessionId]);
  await request(`/events/${project.id}/contribute`, { method: "POST", token: players[0].token, body: { amount: 1500 } });
  assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM ledger_entries WHERE session_id=$1 AND operation_type='EVENT_PROJECT_PLEDGE'", [sessionId])).rows[0].n, 2);
  await jump(sessionId, 15, admin, 4);
  state = await request("/auth/me", { token: players[0].token });
  assert.equal(state.permitCount, 1);
  assert.equal(state.gameEvents.find((event) => event.code === "CITY_PROJECT").status, "DONE");
  assert.equal((await db.query("SELECT COALESCE(SUM(amount_signed),0)::int AS total FROM ledger_entries WHERE session_id=$1 AND operation_type IN ('EVENT_PROJECT_EXCESS','EVENT_PROJECT_REMAINDER')", [sessionId])).rows[0].total, 1000);
  const auction = state.gameEvents.find((event) => event.code === "PERMIT_AUCTION");
  await request(`/events/${auction.id}/contribute`, { method: "POST", token: players[0].token, body: { amount: 1000 } });
  await request(`/events/${auction.id}/contribute`, { method: "POST", token: players[2].token, body: { amount: 1000 } });
  assert.equal((await request("/auth/me", { token: players[0].token })).gameEvents.find((event) => event.code === "PERMIT_AUCTION").totalAmount, 0);
  const auctionSpotlight = (await request("/admin/projector/state", { token: admin })).spotlight;
  assert.equal(auctionSpotlight.code, "PERMIT_AUCTION");
  assert.equal(auctionSpotlight.totalAmount, 0);
  assert.equal(auctionSpotlight.participants, 2);
  await jump(sessionId, 20, admin, 5);
  state = await request("/auth/me", { token: players[0].token });
  assert.equal(state.gameEvents.find((event) => event.code === "PERMIT_AUCTION").status, "TIE");
  assert.equal(state.incomePreview, null);
  await request(`/events/${auction.id}/contribute`, { method: "POST", token: players[2].token, body: { amount: 1500 } });
  await db.query("UPDATE game_events SET tie_ends_at=now()-interval '1 second' WHERE id=$1", [auction.id]);
  await waitFor(async () => (await request("/auth/me", { token: players[2].token })).gameEvents.find((event) => event.id === auction.id).status === "DONE");
  assert.equal((await request("/auth/me", { token: players[2].token })).permitCount, 2);
  const catalog = await request("/market/catalog", { token: players[2].token });
  const store = catalog.find((item) => item.code === "STORE");
  await db.query("UPDATE teams SET electronic_balance=electronic_balance+30000 WHERE id=$1", [beta.teamId]);
  await request("/market/purchases", { method: "POST", token: players[2].token, body: { objectTypeId: store.id, quantity: 3, idempotencyKey: randomUUID() } });
  await request("/market/purchases", { method: "POST", token: players[2].token, body: { objectTypeId: store.id, quantity: 1, idempotencyKey: randomUUID() } });
  assert.equal((await request("/auth/me", { token: players[2].token })).permitCount, 1);
  assert.equal((await request("/market/catalog", { token: players[2].token })).find((item) => item.code === "STORE").builtCount, 4);
  const sawmill = catalog.find((item) => item.code === "SAWMILL");
  const house = catalog.find((item) => item.code === "HOUSE");
  const alphaAsset = await request("/market/purchases", { method: "POST", token: players[0].token, body: { objectTypeId: sawmill.id, quantity: 1, idempotencyKey: randomUUID() } });
  const betaAsset = await request("/market/purchases", { method: "POST", token: players[2].token, body: { objectTypeId: house.id, quantity: 1, idempotencyKey: randomUUID() } });
  await jump(sessionId, 25, admin, 5, "NEGOTIATION");
  const proposed = await request("/supply/agreements", { method: "POST", token: players[0].token, body: { sourceAssetId: alphaAsset.assets.find((item) => item.code === "SAWMILL").id, targetAssetId: betaAsset.assets.find((item) => item.code === "HOUSE").id, targetUnitIndex: 1, duration: 2, pricePerCycle: 500, idempotencyKey: randomUUID() } });
  const oldAgreement = proposed.agreements[0];
  await request(`/supply/agreements/${oldAgreement.id}/accept`, { method: "POST", token: players[2].token });
  await jump(sessionId, 28, admin, 6);
  state = await request("/auth/me", { token: players[0].token });
  assert.notEqual(state.incomePreview, null);
  const old = (await request("/supply", { token: players[0].token })).agreements.find((item) => item.id === oldAgreement.id);
  assert.deepEqual([old.cancelled, old.cancellationReason, old.cancellationPenalty, old.endsQuarter], [true, "CONTRACT_RESET", 0, 6]);
  assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM ledger_entries WHERE session_id=$1 AND operation_type='SUPPLY_PAYMENT' AND idempotency_key LIKE $2", [sessionId, `${oldAgreement.id}:6:%`])).rows[0].n, 0);
  const replacement = await request("/supply/agreements", { method: "POST", token: players[0].token, body: { sourceAssetId: oldAgreement.sourceAssetId, targetAssetId: oldAgreement.targetAssetId, targetUnitIndex: 1, duration: 2, pricePerCycle: 500, idempotencyKey: randomUUID() } });
  const newAgreement = replacement.agreements.find((item) => item.id !== oldAgreement.id);
  await request(`/supply/agreements/${newAgreement.id}/accept`, { method: "POST", token: players[2].token });
  assert.equal((await request("/supply", { token: players[0].token })).agreements.find((item) => item.id === newAgreement.id).startsQuarter, 7);
  const recoveryBeforePause = new Date(state.gameEvents.find((event) => event.code === "CONTRACT_RESET").recoveryEndsAt).getTime();
  await request("/admin/pause", { method: "POST", token: admin });
  assert.equal((await request("/admin/projector/state", { token: admin })).spotlight, null);
  await request("/supply/agreements", { method: "POST", token: players[0].token, body: { sourceAssetId: oldAgreement.sourceAssetId, targetAssetId: oldAgreement.targetAssetId, targetUnitIndex: 1, duration: 2, pricePerCycle: 500, idempotencyKey: randomUUID() }, status: 409 });
  await db.query("UPDATE game_sessions SET paused_at=paused_at-interval '2 minutes' WHERE id=$1", [sessionId]);
  const resumed = await request("/admin/resume", { method: "POST", token: admin });
  const recoveryAfterPause = new Date(resumed.gameEvents.find((event) => event.code === "CONTRACT_RESET").recoveryEndsAt).getTime();
  assert.ok(recoveryAfterPause - recoveryBeforePause >= 120000);
  await request("/admin/finish", { method: "POST", token: admin });
  assert.equal((await request("/admin/projector/state", { token: admin })).spotlight, null);
  const earlyOrganizer = await request("/admin/login", { method: "POST", body: { code: "create" } });
  admin = earlyOrganizer.token;
  const earlySessionId = earlyOrganizer.sessionId;
  await request("/admin/timeline", { method: "PATCH", token: admin, body: { negotiationAfterCycles: [], scheduledEvents: [{ cycle: 1, code: "CITY_PROJECT", targetAmount: 5000 }] } });
  const earlyPlayer = await request("/lobby/join", { method: "POST", body: { code: earlyOrganizer.snapshot.codes.player, deviceId: randomUUID() } });
  const earlyMate = await request("/lobby/join", { method: "POST", body: { code: earlyOrganizer.snapshot.codes.player, deviceId: randomUUID() } });
  const earlyRival = await request("/lobby/join", { method: "POST", body: { code: earlyOrganizer.snapshot.codes.player, deviceId: randomUUID() } });
  const earlyRivalMate = await request("/lobby/join", { method: "POST", body: { code: earlyOrganizer.snapshot.codes.player, deviceId: randomUUID() } });
  const earlyTeam = await request("/lobby/teams", { method: "POST", token: earlyPlayer.token, body: { name: "Возврат", color: "#40a89c", avatar: 1, playerName: "Игрок" } });
  const earlyRivalTeam = await request("/lobby/teams", { method: "POST", token: earlyRival.token, body: { name: "Соперник", color: "#5577bb", avatar: 2, playerName: "Игрок" } });
  await request(`/lobby/teams/${earlyTeam.teamId}/join`, { method: "POST", token: earlyMate.token, body: { playerName: "Напарник" } });
  await request(`/lobby/teams/${earlyRivalTeam.teamId}/join`, { method: "POST", token: earlyRivalMate.token, body: { playerName: "Напарник" } });
  await db.query("UPDATE station_readiness SET ready=true WHERE session_id=$1 AND enabled=true", [earlySessionId]);
  await db.query("UPDATE teams SET electronic_balance=20000 WHERE session_id=$1", [earlySessionId]);
  const earlyStarted = await request("/admin/start", { method: "POST", token: admin });
  const earlyProject = earlyStarted.gameEvents.find((event) => event.code === "CITY_PROJECT");
  const earlyBalance = async () => (await request("/auth/me", { token: earlyPlayer.token })).teams.find((team) => team.id === earlyTeam.teamId).balance;
  const balanceBeforePledge = await earlyBalance();
  await request(`/events/${earlyProject.id}/contribute`, { method: "POST", token: earlyPlayer.token, body: { amount: 1000 } });
  assert.equal(await earlyBalance(), balanceBeforePledge - 1000);
  await request("/admin/finish", { method: "POST", token: admin });
  assert.equal(await earlyBalance(), balanceBeforePledge);
  assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM ledger_entries WHERE session_id=$1 AND operation_type='EVENT_EARLY_FINISH_REFUND'", [earlySessionId])).rows[0].n, 1);
  console.log("BPT events passed: six events, pause timing, and early-finish refunds");
} finally {
  if (admin) await request("/admin/finish", { method: "POST", token: admin }).catch(() => {});
  await db.end();
}
