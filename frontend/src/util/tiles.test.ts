import { describe, expect, it } from "vitest";
import { tileServer } from "./tiles.ts";

describe("tileServer", () => {
	it("uses Esri's light canvas in light mode", () => {
		const tiles = tileServer("light");

		expect(tiles.url).toContain("World_Light_Gray_Base");
		expect(tiles.url).toContain("{z}/{y}/{x}");
		expect(tiles.attribution).toContain("Esri");
		expect(tiles.attribution).not.toContain("OpenStreetMap");
	});

	it("uses Esri's dark canvas in dark mode", () => {
		const tiles = tileServer("dark");

		expect(tiles.url).toContain("World_Dark_Gray_Base");
		expect(tiles.url).toContain("{z}/{y}/{x}");
		expect(tiles.attribution).toContain("Esri");
	});

	it("never uses a basemap that requires an api key", () => {
		for (const mode of ["light", "dark"] as const) {
			expect(tileServer(mode).url).not.toContain("cartocdn");
		}
	});
});
