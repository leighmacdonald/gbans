import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { UserThreadActivitySchema } from "../../rpc/forum/v1/forum_pb.ts";

const state = vi.hoisted(() => ({
	threads: [] as { threadId: number; threadTitle: string; forumTitle: string; messageId: string; excerpt: string }[],
	isLoading: false,
}));

vi.mock("@connectrpc/connect-query", () => ({
	useQuery: () => ({
		data: {
			threads: state.threads.map((t) =>
				create(UserThreadActivitySchema, {
					forumThreadId: t.threadId,
					forumId: 1,
					forumTitle: t.forumTitle,
					threadTitle: t.threadTitle,
					forumMessageId: t.messageId,
					lastActivity: create(TimestampSchema, { seconds: 1_800_000_000n }),
					excerpt: t.excerpt,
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

const { ForumRecentThreadsCard } = await import("./ForumRecentThreadsCard.tsx");

const render = () =>
	renderToString(<ForumRecentThreadsCard steamId={"76561198000000001"} />).replaceAll("<!-- -->", "");

describe("ForumRecentThreadsCard", () => {
	it("links each thread to the player's post in it", () => {
		state.isLoading = false;
		state.threads = [
			{
				threadId: 87,
				threadTitle: "Bots on the mge server",
				forumTitle: "General",
				messageId: "101",
				excerpt: "hi",
			},
			{ threadId: 63, threadTitle: "Medic movement basics", forumTitle: "Memes", messageId: "117", excerpt: "" },
		];

		const html = render();

		expect(html).toContain('href="/forums/thread/87#101"');
		expect(html).toContain('href="/forums/thread/63#117"');
		expect(html).toContain("Bots on the mge server");
		expect(html).toContain("Memes");
		expect(html).toContain("hi");
	});

	it("shows an empty state when the player has no posts", () => {
		state.isLoading = false;
		state.threads = [];

		expect(render()).toContain("No forum posts yet.");
	});

	it("does not render rows while loading", () => {
		state.isLoading = true;
		state.threads = [
			{ threadId: 1, threadTitle: "Invisible Thread Title", forumTitle: "General", messageId: "2", excerpt: "" },
		];

		expect(render()).not.toContain("Invisible Thread Title");
	});
});
