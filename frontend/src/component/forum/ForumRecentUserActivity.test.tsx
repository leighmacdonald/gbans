import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { UserActivitySchema } from "../../rpc/forum/v1/forum_pb.ts";

const state = vi.hoisted(() => ({
	users: [] as { steamId: bigint; personaName: string }[],
	isLoading: false,
}));

vi.mock("@connectrpc/connect-query", () => ({
	useQuery: () => ({
		data: {
			userActivity: state.users.map((u) =>
				create(UserActivitySchema, {
					steamId: u.steamId,
					personaName: u.personaName,
					avatarHash: "abchash",
					createdOn: create(TimestampSchema, { seconds: 1n }),
				}),
			),
		},
		isLoading: state.isLoading,
	}),
}));

// RouterLink needs a router in context, which the server renderer has no way to build.
vi.mock("../RouterLink.tsx", () => ({
	default: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

const { ForumRecentUserActivity } = await import("./ForumRecentUserActivity.tsx");

const render = () => renderToString(<ForumRecentUserActivity />).replaceAll("<!-- -->", "");

describe("ForumRecentUserActivity", () => {
	it("lists every online user", () => {
		state.users = [
			{ steamId: 76561198000000001n, personaName: "Alice" },
			{ steamId: 76561198000000002n, personaName: "Bob" },
		];
		state.isLoading = false;

		const html = render();

		expect(html).toContain("Users Online 2");
		expect(html).toContain("Alice");
		expect(html).toContain("Bob");
		expect(html).toContain("/profile/76561198000000001");
		// Each entry shows the player's steam avatar next to their name.
		expect(html).toContain("avatars.steamstatic.com/abchash.jpg");
	});

	it("shows an empty state when nobody is online", () => {
		state.users = [];
		state.isLoading = false;

		const html = render();

		expect(html).toContain("Users Online 0");
		expect(html).toContain("Nobody is online right now.");
	});
});
