import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AwardScope, PlayerAwardSchema } from "../../rpc/stats/v1/stats_pb.ts";

const state = vi.hoisted(() => ({
	awards: [] as unknown[],
	isLoading: false,
	isError: false,
}));

vi.mock("@connectrpc/connect-query", () => ({
	useQuery: () => ({ data: { awards: state.awards }, isLoading: state.isLoading, isError: state.isError }),
}));

const { PlayerAwardsCard } = await import("./PlayerAwardsCard.tsx");

const period = (iso: string) => create(TimestampSchema, { seconds: BigInt(Date.parse(iso) / 1000) });

const award = (
	rank: number,
	title: string,
	scope = AwardScope.DAILY,
	wins = 1,
	statsBucketId = 1,
	bucketName = "casual",
) =>
	create(PlayerAwardSchema, {
		awardKey: `${title}-${rank}-${scope}-${statsBucketId}`,
		category: "combat",
		title,
		verb: "kills",
		scope,
		periodStart: period("2026-10-30T00:00:00Z"),
		rank,
		count: BigInt(120 / rank),
		wins,
		statsBucketId,
		bucketName,
	});

// React inserts comment separators between static and dynamic text nodes.
const render = () => renderToString(<PlayerAwardsCard steamId={"76561198021802443"} />).replaceAll("<!-- -->", "");

describe("PlayerAwardsCard", () => {
	it("splits awards into groups by time period, widest first", () => {
		state.awards = [
			award(1, "Most Kills"),
			award(2, "Most Healing"),
			award(1, "Healing Hands", AwardScope.ALLTIME),
			award(3, "Blocker"),
		];
		state.isLoading = false;
		state.isError = false;

		const html = render();

		expect(html).toContain("Casual Awards (4)");

		// One section per period, widest window first.
		const allTimeSection = html.indexOf("All time (1)");
		const dailySection = html.indexOf("Daily (3)");
		expect(allTimeSection).toBeGreaterThan(-1);
		expect(dailySection).toBeGreaterThan(allTimeSection);

		// Within a period the winners sit above the runner ups.
		const lastWinner = html.indexOf("Most Kills");
		const firstRunnerUp = Math.min(html.indexOf("Most Healing"), html.indexOf("Blocker"));
		expect(lastWinner).toBeLessThan(firstRunnerUp);

		// The win count is pinned to the right edge of the tile row.
		expect(html).toContain("margin-left:auto");

		// The trophy glyph carries its dark outline.
		expect(html).toContain("drop-shadow");

		// Each tile shows its placing and count.
		expect(html).toContain("2nd");
		expect(html).toContain("3rd");
		expect(html).toContain("120");
	});

	it("gives each stats group its own container named after the group", () => {
		state.awards = [
			award(1, "Most Kills", AwardScope.DAILY, 3, 1, "casual"),
			award(1, "Most Kills", AwardScope.DAILY, 2, 2, "1ku"),
			award(2, "Most Healing", AwardScope.DAILY, 1, 2, "1ku"),
		];
		state.isLoading = false;
		state.isError = false;

		const html = render();

		// One container per stats group, each with its own win total.
		const casual = html.indexOf("Casual Awards (3)");
		const competitive = html.indexOf("1ku Awards (3)");
		expect(casual).toBeGreaterThan(-1);
		expect(competitive).toBeGreaterThan(casual);

		// The awards do not leak into the other group's container.
		const casualContainer = html.slice(casual, competitive);
		expect(casualContainer).toContain("Most Kills");
		expect(casualContainer).not.toContain("Most Healing");
	});

	it("shows a win count for awards won across several periods", () => {
		state.awards = [award(1, "Most Kills", AwardScope.DAILY, 9), award(1, "Healing Hands")];
		state.isLoading = false;
		state.isError = false;

		const html = render();

		expect(html).toContain("9 wins");
		expect(html).toContain("Won in 9 days");
		// Section and card totals count every win, not just distinct awards.
		expect(html).toContain("Daily (10)");
		expect(html).toContain("Casual Awards (10)");
		// The group and the most recent win are shown alongside the count.
		expect(html).toContain("Daily");
		expect(html).toContain("Last won Oct 30, 2026");
		// A single win still shows its count.
		expect(html).toContain("1 win");
	});

	it("omits the date for all-time awards", () => {
		state.awards = [award(1, "Most Kills", AwardScope.ALLTIME)];
		state.isLoading = false;
		state.isError = false;

		const html = render();

		expect(html).toContain("All time");
		expect(html).not.toContain("Oct 30");
		expect(html).not.toContain("2026");
	});

	it("omits periods the player has no awards in", () => {
		state.awards = [award(1, "Most Kills")];
		state.isLoading = false;
		state.isError = false;

		const html = render();

		expect(html).toContain("Daily (1)");
		expect(html).not.toContain("Weekly");
		expect(html).not.toContain("Monthly");
		expect(html).not.toContain("All time");
	});

	it("shows an empty state when the player has no awards", () => {
		state.awards = [];
		state.isLoading = false;
		state.isError = false;

		expect(render()).toContain("No awards won yet.");
	});

	it("renders nothing when the query fails", () => {
		state.awards = [];
		state.isLoading = false;
		state.isError = true;

		expect(render()).toBe("");
	});
});
