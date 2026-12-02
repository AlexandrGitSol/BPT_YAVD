import assert from "node:assert/strict";
import { clearAccess, getAccess, getTabAccess, saveAccess } from "../apps/web/src/lib/lobby-client.ts";

class Storage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

globalThis.localStorage = new Storage();
const firstTab = new Storage();
const secondTab = new Storage();
const first = { token: "first-token", sessionId: "same-session", role: "ORGANIZER" };
const second = { token: "second-token", sessionId: "same-session", role: "ORGANIZER" };

localStorage.setItem("skyline-access-v1", JSON.stringify(first));
globalThis.sessionStorage = firstTab;
assert.deepEqual(getAccess(), first);
assert.deepEqual(getTabAccess(), first);

globalThis.sessionStorage = secondTab;
assert.equal(getTabAccess(), null);
saveAccess(second);
assert.deepEqual(getAccess(), second);
clearAccess();
assert.equal(getAccess(), null);

globalThis.sessionStorage = firstTab;
assert.deepEqual(getAccess(), first);
clearAccess();
assert.equal(getAccess(), null);
assert.equal(localStorage.getItem("skyline-access-v1"), null);

console.log("Admin tab access: one tab can log out without removing another tab's login");
