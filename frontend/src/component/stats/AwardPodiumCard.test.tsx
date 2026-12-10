import { create } from "@bufbuild/protobuf";
import type { ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PersonDisplaySchema } from "../../rpc/person/v1/person_core_pb.ts";
import { AwardWinnerSchema } from "../../rpc/stats/v1/stats_pb.ts";
import { AwardPodiumCard } from "./AwardPodiumCard.tsx";

const winner = (rank: number, name: string, count: number) =>
	create(AwardWinnerSchema, {
		rank,
		count: BigInt(count),
		player: create(PersonDisplaySchema, {
			steamId: 76561197960265729n + BigInt(rank),
			name,
			avatarHash: "f".repeat(40),
		}),
	});

// React inserts comment separators between static and dynamic text nodes, so
// they are stripped before matching on the rendered text.
const renderWithRouter = (element: ReactElement) => renderToString(element).replaceAll("<!-- -->", "");
describe("AwardPodiumCard", () => {
	it("renders the title, the verb and every placing in order", () => {
		const html = renderWithRouter(
			<AwardPodiumCard
				title="Most Kills"
				verb="kills"
				winners={[winner(1, "TopFragger", 180), winner(2, "Second", 120), winner(3, "Third", 60)]}
			/>,
		);

		expect(html).toContain("Most Kills");
		expect(html).toContain("most kills");
		expect(html).toContain("#1");
		expect(html).toContain("#2");
		expect(html).toContain("#3");
		expect(html).toContain("TopFragger");
		expect(html).toContain("Second");
		expect(html).toContain("Third");

		const html180 = html.indexOf("TopFragger");
		const html120 = html.indexOf("Second");
		const html60 = html.indexOf("Third");
		expect(html180).toBeLessThan(html120);
		expect(html120).toBeLessThan(html60);
	});

	it("uses the friendly weapon name for per-weapon awards", () => {
		const html = renderWithRouter(
			<AwardPodiumCard
				title="Top spy_cicle"
				verb="kills"
				variant="spy_cicle"
				winners={[winner(1, "Fridge", 42)]}
			/>,
		);

		expect(html).toContain("Top The Spy-Cicle");
		expect(html).not.toContain("spy_cicle");
	});

	it("shows an empty state when nobody qualified", () => {
		const html = renderWithRouter(<AwardPodiumCard title="Most Healing" verb="health healed" winners={[]} />);

		expect(html).toContain("Most Healing");
		expect(html).toContain("No qualifying players.");
	});

	it("renders a single winner without runner up rows", () => {
		const html = renderWithRouter(
			<AwardPodiumCard title="Most Captures" verb="captures" winners={[winner(1, "Solo", 9)]} />,
		);

		expect(html).toContain("Solo");
		expect(html).not.toContain("#2");
	});
});
