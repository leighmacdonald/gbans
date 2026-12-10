import { describe, expect, it } from "vitest";
import { friendlyWeaponName } from "./weapons.ts";

describe("friendlyWeaponName", () => {
	it("maps internal weapon codes to their display names", () => {
		expect(friendlyWeaponName("spy_cicle")).toBe("The Spy-Cicle");
		expect(friendlyWeaponName("tf_projectile_rocket")).toBe("Rocket Launcher");
		expect(friendlyWeaponName("obj_minisentry")).toBe("Mini-Sentry");
		expect(friendlyWeaponName("crusaders_crossbow")).toBe("Crusader's Crossbow");
		expect(friendlyWeaponName("ubersaw")).toBe("Übersaw");
	});

	it("title-cases codes that have no mapping yet", () => {
		expect(friendlyWeaponName("brand_new_weapon")).toBe("Brand New Weapon");
		expect(friendlyWeaponName("wrench")).toBe("Wrench");
	});

	it("does not map non-weapon variants", () => {
		// Pseudo variants keep their code so they stay recognisable in filters.
		expect(friendlyWeaponName("world")).toBe("World");
		expect(friendlyWeaponName("taunt_pyro")).toBe("Taunt Pyro");
	});
});
