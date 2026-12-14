import { describe, expect, it } from "vitest";
import { parseVideoUrl } from "./VideoEmbed.tsx";

describe("parseVideoUrl", () => {
	it("recognises the youtube url shapes", () => {
		const expected = { kind: "iframe", src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" };

		for (const url of [
			"https://www.youtube.com/watch?v=dQw4w9WgXcQ",
			"https://youtube.com/watch?v=dQw4w9WgXcQ&t=30s",
			"https://youtu.be/dQw4w9WgXcQ",
			"https://m.youtube.com/watch?v=dQw4w9WgXcQ",
			"https://www.youtube.com/shorts/dQw4w9WgXcQ",
			"https://www.youtube.com/embed/dQw4w9WgXcQ",
			"https://www.youtube.com/live/dQw4w9WgXcQ",
		]) {
			expect(parseVideoUrl(url)).toEqual(expected);
		}
	});

	it("recognises vimeo", () => {
		expect(parseVideoUrl("https://vimeo.com/76979871")).toEqual({
			kind: "iframe",
			src: "https://player.vimeo.com/video/76979871",
		});
		expect(parseVideoUrl("https://player.vimeo.com/video/76979871")).toEqual({
			kind: "iframe",
			src: "https://player.vimeo.com/video/76979871",
		});
	});

	it("treats video files as playable media, including relative asset urls", () => {
		expect(parseVideoUrl("https://example.com/clip.mp4")).toEqual({
			kind: "file",
			src: "https://example.com/clip.mp4",
		});
		expect(parseVideoUrl("https://example.com/clip.webm?token=1")).toEqual({
			kind: "file",
			src: "https://example.com/clip.webm?token=1",
		});
		expect(parseVideoUrl("/asset/abc/clip.mp4")).toEqual({ kind: "file", src: "/asset/abc/clip.mp4" });
	});

	it("ignores everything else", () => {
		for (const url of [
			undefined,
			"",
			"https://www.youtube.com/",
			"https://www.youtube.com/watch?v=",
			"https://example.com/page",
			"https://example.com/image.png",
			"ftp://example.com/clip.mp4",
			"javascript:alert(1)",
			"not a url",
		]) {
			expect(parseVideoUrl(url)).toBeNull();
		}
	});
});
