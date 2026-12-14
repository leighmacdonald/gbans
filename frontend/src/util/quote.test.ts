import { describe, expect, it } from "vitest";
import { buildQuoteBlock, quoteBodyLimit } from "./quote.ts";

const target = (bodyMd: string, author = "dreamki") => ({
	author,
	bodyMd,
	reference: "#246",
	url: "/forums/thread/105#246",
});

describe("buildQuoteBlock", () => {
	it("attributes the quote and links back to the post", () => {
		expect(buildQuoteBlock(target("hello"))).toBe(
			"> **dreamki** wrote ([#246](/forums/thread/105#246)):\n>\n> hello\n\n",
		);
	});

	it("quotes every line and keeps blank lines inside the block", () => {
		expect(buildQuoteBlock(target("first\n\nsecond"))).toBe(
			"> **dreamki** wrote ([#246](/forums/thread/105#246)):\n>\n> first\n>\n> second\n\n",
		);
	});

	it("trims long posts", () => {
		const block = buildQuoteBlock(target("a".repeat(quoteBodyLimit + 50)));
		const quotedLength = block.split("\n")[3].length;

		expect(quotedLength).toBeLessThanOrEqual(quoteBodyLimit + 3);
		expect(block).toContain("…");
	});

	it("falls back to a placeholder and escapes markdown in the name", () => {
		expect(buildQuoteBlock(target("hi", ""))).toContain("**Anonymous**");
		expect(buildQuoteBlock(target("hi", "a*b_c"))).toContain("**a\\*b\\_c**");
	});

	it("uses whatever reference label and url the caller supplies", () => {
		const block = buildQuoteBlock({
			author: "rotorooteur",
			bodyMd: "appeal text",
			reference: "#12",
			url: "/ban/7#msg-12",
		});

		expect(block).toContain("([#12](/ban/7#msg-12))");
	});
});
