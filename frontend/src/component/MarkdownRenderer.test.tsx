import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MarkDownRenderer } from "./MarkdownRenderer.tsx";

// RouterLink needs a router in context, which the server renderer has no way to build.
vi.mock("./RouterLink.tsx", () => ({
	default: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

const render = (bodyMd: string) => renderToString(<MarkDownRenderer bodyMd={bodyMd} assetURL={""} />);

describe("MarkDownRenderer video embeds", () => {
	it("embeds a bare youtube url as a player", () => {
		const html = render("watch this\n\nhttps://youtu.be/dQw4w9WgXcQ");

		expect(html).toContain("<iframe");
		expect(html).toContain("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
		// React serializes the property as allowFullScreen; browsers treat both as fullscreen.
		expect(html.toLowerCase()).toContain("allowfullscreen");
	});

	it("embeds a direct video file instead of linking to it", () => {
		const html = render("https://cdn.example.com/clip.mp4");

		expect(html).toContain("<video");
		expect(html).toContain("https://cdn.example.com/clip.mp4");
	});

	it("leaves a labelled markdown link alone", () => {
		const html = render("[my clip](https://youtu.be/dQw4w9WgXcQ)");

		expect(html).not.toContain("<iframe");
		expect(html).toContain('href="https://youtu.be/dQw4w9WgXcQ"');
	});

	it("renders a quoted reply as a blockquote", () => {
		const html = render("> **dreamki** wrote ([#246](/forums/thread/105#246)):\n>\n> quoted text");

		expect(html).toContain("<blockquote");
		expect(html).toContain('href="/forums/thread/105#246"');
		expect(html).toContain("quoted text");
	});

	it("leaves non video links and images alone", () => {
		const html = render("https://example.com/page\n\n![shot](https://example.com/a.png)");

		expect(html).not.toContain("<iframe");
		expect(html).not.toContain("<video");
		expect(html).toContain("<img");
	});
});
