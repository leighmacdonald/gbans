import { create } from "@bufbuild/protobuf";
import { DurationSchema, TimestampSchema } from "@bufbuild/protobuf/wkt";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MapSchema } from "../../rpc/maps/v1/maps_pb.ts";
import { SpeedrunPlacementSchema } from "../../rpc/speedruns/v1/speedruns_pb.ts";

const state = vi.hoisted(() => ({
	placements: [] as unknown[],
	isLoading: false,
	isError: false,
}));

vi.mock("@connectrpc/connect-query", () => ({
	useQuery: () => ({
		data: { placements: state.placements },
		isLoading: state.isLoading,
		isError: state.isError,
	}),
}));

const { PlayerSpeedrunsCard } = await import("./PlayerSpeedrunsCard.tsx");

const placement = (rank: number, mapName: string, playerCount = 12) =>
	create(SpeedrunPlacementSchema, {
		speedrunId: rank,
		rank,
		map: create(MapSchema, { name: mapName }),
		category: "24_40",
		duration: create(DurationSchema, { seconds: 75n }),
		createdOn: create(TimestampSchema, { seconds: BigInt(Date.parse("2026-10-30T00:00:00Z") / 1000) }),
		playerCount,
	});

const render = () => renderToString(<PlayerSpeedrunsCard steamId={"76561198021802443"} />).replaceAll("<!-- -->", "");

describe("PlayerSpeedrunsCard", () => {
	it("groups placements by placing, first places leading", () => {
		state.placements = [
			placement(2, "cp_badlands"),
			placement(1, "cp_process"),
			placement(3, "cp_granary"),
			placement(1, "cp_sunshine"),
		];
		state.isLoading = false;
		state.isError = false;

		const html = render();

		expect(html).toContain("1000 Uncles Speedruns (4)");

		const first = html.indexOf("1st (2)");
		const second = html.indexOf("2nd (1)");
		const third = html.indexOf("3rd (1)");
		expect(first).toBeGreaterThan(-1);
		expect(second).toBeGreaterThan(first);
		expect(third).toBeGreaterThan(second);

		// The map tiles sit under their placing, so the wins come first.
		expect(html.indexOf("cp_process")).toBeLessThan(html.indexOf("cp_badlands"));
		expect(html.indexOf("cp_sunshine")).toBeLessThan(html.indexOf("cp_granary"));

		// Each tile carries the run details.
		expect(html).toContain("1:15");
		expect(html).toContain("24v40");
		expect(html).toContain("Oct 30, 2026");
		expect(html).toContain("12");
		expect(html).toContain("drop-shadow");
	});

	it("links each tile to the map leaderboard", () => {
		state.placements = [placement(1, "cp_process")];
		state.isLoading = false;
		state.isError = false;

		expect(render()).toContain('href="/speedruns/cp_process"');
	});

	it("shows an empty state when the player has no podium finishes", () => {
		state.placements = [];
		state.isLoading = false;
		state.isError = false;

		const html = render();

		expect(html).toContain("No top three times yet.");
		expect(html).not.toContain("1st");
	});

	it("renders placeholders while loading", () => {
		state.placements = [];
		state.isLoading = true;
		state.isError = false;

		const html = render();

		expect(html).toContain("MuiSkeleton");
		expect(html).not.toContain("No top three times yet.");
	});

	it("renders nothing when the query fails", () => {
		state.placements = [];
		state.isLoading = false;
		state.isError = true;

		expect(render()).toBe("");
	});
});
