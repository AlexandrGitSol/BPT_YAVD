import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const app = join(process.cwd(), "src", "app");
const page = (route: string) => join(app, route, "page.tsx");

describe("route separation", () => {
  it("keeps the live player flow outside the preview namespace", () => {
    for (const route of ["", "lobby/choice", "lobby/create-team", "lobby/join-team", "lobby/waiting", "lobby/error", "lobby/game"]) {
      expect(existsSync(page(route)), route).toBe(true);
    }
    for (const route of ["lobby", "lobby/entry", "lobby/choice", "lobby/create-team", "lobby/join-team", "lobby/waiting", "lobby/error", "lobby/game", "tenders-admin"]) {
      expect(existsSync(page(`interfaces/${route}`)), route).toBe(false);
    }
  });

  it("keeps live stations and isolated previews at distinct URLs", () => {
    for (const route of ["atm", "bank", "construction", "patents", "medicine", "mayor"]) {
      expect(existsSync(page(route)), route).toBe(true);
      expect(existsSync(page(`interfaces/${route}`)), route).toBe(true);
    }
    expect(existsSync(page("tenders-admin"))).toBe(true);
    expect(existsSync(page("interfaces/player"))).toBe(true);
  });

  it("does not navigate live users into the preview namespace", () => {
    for (const name of ["lobby-entry", "lobby-choice", "lobby-screens", "lobby-waiting", "admin-lobby"]) {
      const source = readFileSync(join(process.cwd(), "src", "components", "skyline", `${name}.tsx`), "utf8");
      expect(source, name).not.toContain('"/interfaces/');
    }
  });
});
