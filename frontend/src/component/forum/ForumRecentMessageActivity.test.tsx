import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MessageSchema } from "../../rpc/forum/v1/forum_pb.ts";

const state = vi.hoisted(() => ({
	messages: [] as { id: number; title: string; personaName: string; seconds: number }[],
	isLoading: false,
}));

vi.mock("@connectrpc/connect-query", () => ({
	useQuery: () => ({
		data: {
			messages: state.messages.map((m) =>
				create(MessageSchema, {
					forumMessageId: BigInt(m.id),
					forumThreadId: 5,
					sourceId: 76561198000000001n,
					title: m.title,
					personaName: m.personaName,
					bodyMd: "body",
					createdOn: create(TimestampSchema, { seconds: BigInt(m.seconds) }),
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

const { ForumRecentMessageActivity } = await import("./ForumRecentmessageActivity.tsx");

const render = () => renderToString(<ForumRecentMessageActivity />).replaceAll("<!-- -->", "");

describe("ForumRecentMessageActivity", () => {
	it("links each recent message to its post", () => {
		state.messages = [
			{ id: 12, title: "Thread one", personaName: "Alice", seconds: 1_700_000_000 },
			{ id: 34, title: "Thread two", personaName: "Bob", seconds: 1_700_000_600 },
		];
		state.isLoading = false;

		const html = render();

		expect(html).toContain("Thread one");
		expect(html).toContain("Thread two");
		expect(html).toContain("Alice");
		expect(html).toContain("/forums/thread/5#12");
		expect(html).toContain("/forums/thread/5#34");
		expect(html).toContain("/profile/76561198000000001");
	});

	it("shows an empty state when there are no posts", () => {
		state.messages = [];
		state.isLoading = false;

		expect(render()).toContain("No posts yet.");
	});
});
