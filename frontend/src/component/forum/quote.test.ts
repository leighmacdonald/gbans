import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { MessageSchema } from "../../rpc/forum/v1/forum_pb.ts";
import { buildQuoteBlock, quoteBodyLimit } from "./quote.ts";

const message = (bodyMd: string, personaName = "dreamki") =>
	create(MessageSchema, {
		// int64 fields are generated as strings.
		forumMessageId: "246",
		forumThreadId: 105,
		sourceId: "76561199093644873",
		personaName,
		bodyMd,
	});

describe("buildQuoteBlock", () => {
	it("attributes the quote and links back to the post", () => {
		expect(buildQuoteBlock(message("hello"))).toBe(
			"> **dreamki** wrote ([#246](/forums/thread/105#246)):\n>\n> hello\n\n",
		);
	});

	it("quotes every line and keeps blank lines inside the block", () => {
		expect(buildQuoteBlock(message("first\n\nsecond"))).toBe(
			"> **dreamki** wrote ([#246](/forums/thread/105#246)):\n>\n> first\n>\n> second\n\n",
		);
	});

	it("trims long posts", () => {
		const block = buildQuoteBlock(message("a".repeat(quoteBodyLimit + 50)));
		const quotedLength = block.split("\n")[3].length;

		expect(quotedLength).toBeLessThanOrEqual(quoteBodyLimit + 3);
		expect(block).toContain("…");
	});

	it("falls back to the steam id and escapes markdown in the name", () => {
		expect(buildQuoteBlock(message("hi", ""))).toContain("**76561199093644873**");
		expect(buildQuoteBlock(message("hi", "a*b_c"))).toContain("**a\\*b\\_c**");
	});
});
