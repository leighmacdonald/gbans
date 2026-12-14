import Box from "@mui/material/Box";
import { styled } from "@mui/material/styles";

/**
 * A video link that markdown messages can turn into a player. Only providers we
 * recognise are embedded; anything else stays a normal link so a message can
 * never inject an arbitrary frame.
 */
export type VideoSource = { kind: "iframe"; src: string } | { kind: "file"; src: string };

const youtubeHosts = new Set([
	"youtube.com",
	"www.youtube.com",
	"m.youtube.com",
	"youtu.be",
	"youtube-nocookie.com",
	"www.youtube-nocookie.com",
]);
const vimeoHosts = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);
const videoFilePattern = /\.(mp4|m4v|webm|ogv|ogg|mov)$/i;

const youtubeID = (url: URL): string => {
	if (url.hostname === "youtu.be") {
		return url.pathname.slice(1).split("/")[0] ?? "";
	}

	if (url.pathname === "/watch") {
		return url.searchParams.get("v") ?? "";
	}

	const match = /^\/(?:embed|shorts|live|v)\/([\w-]{6,})/.exec(url.pathname);

	return match?.[1] ?? "";
};

/**
 * Resolves a link into something playable. Relative URLs are accepted for files
 * because gbans serves its own uploads from the same origin.
 */
export const parseVideoUrl = (raw?: string): VideoSource | null => {
	const trimmed = raw?.trim();
	if (!trimmed) {
		return null;
	}

	let url: URL;
	try {
		url = new URL(trimmed, "http://localhost");
	} catch {
		return null;
	}

	if (url.protocol !== "http:" && url.protocol !== "https:") {
		return null;
	}

	if (youtubeHosts.has(url.hostname)) {
		const id = youtubeID(url);

		return id ? { kind: "iframe", src: `https://www.youtube-nocookie.com/embed/${id}` } : null;
	}

	if (vimeoHosts.has(url.hostname)) {
		const id = /(\d{5,})/.exec(url.pathname)?.[1];

		return id ? { kind: "iframe", src: `https://player.vimeo.com/video/${id}` } : null;
	}

	if (videoFilePattern.test(url.pathname)) {
		return { kind: "file", src: trimmed };
	}

	return null;
};

// Native elements so the frameborder/allowfullscreen/referrerpolicy attributes
// reach the browser with their correct (lowercase) names.
const Frame = styled("iframe")({
	position: "absolute",
	inset: 0,
	width: "100%",
	height: "100%",
	border: 0,
});

const Player = styled("video")({
	display: "block",
	width: "100%",
	maxWidth: 720,
	maxHeight: 480,
	marginTop: 8,
	marginBottom: 8,
	borderRadius: 4,
	backgroundColor: "#000",
});

export const VideoEmbed = ({ source, title }: { source: VideoSource; title?: string }) => {
	if (source.kind === "file") {
		return <Player src={source.src} title={title} controls preload={"metadata"} />;
	}

	return (
		<Box
			// A span keeps the player inside the markdown paragraph's phrasing
			// content instead of nesting a block element in a <p>.
			component={"span"}
			sx={{
				display: "block",
				position: "relative",
				width: "100%",
				maxWidth: 640,
				aspectRatio: "16 / 9",
				my: 1,
				borderRadius: 1,
				overflow: "hidden",
				backgroundColor: "common.black",
			}}
		>
			<Frame
				src={source.src}
				title={title ?? "Embedded video"}
				allow={"accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"}
				allowFullScreen
				loading={"lazy"}
				referrerPolicy={"strict-origin-when-cross-origin"}
			/>
		</Box>
	);
};
