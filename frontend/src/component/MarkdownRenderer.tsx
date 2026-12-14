import Box from "@mui/material/Box";
import { alpha } from "@mui/material/styles";
import Typography from "@mui/material/Typography";
import { MuiMarkdown, type Options } from "mui-markdown";
import { type JSX, type ReactNode, useMemo } from "react";
import { ImageBox } from "./ImageBox.tsx";
import RouterLink from "./RouterLink.tsx";
import { parseVideoUrl, VideoEmbed } from "./VideoEmbed.tsx";

const renderLinks = (bodyMd: string, assetUrl: string): string => {
	return bodyMd
		.replace("/^[\u200B\u200C\u200D\u200E\u200F\uFEFF]/", "")
		.replace(/(wiki:\/\/)/gi, "/wiki/")
		.replace(/(media:\/\/)/gi, assetUrl !== "" ? assetUrl : "/asset/" + "/");
};

interface MDImgProps {
	children: JSX.Element;
	src: string;
	alt: string;
	title: string;
}

const MDImg = ({ src, alt }: MDImgProps) => {
	return <ImageBox src={src} alt={alt} key={alt} maxWidth={"100%"} maxHeight={"100%"} />;
};

interface MDLnkProps {
	children: JSX.Element;
	href: string;
	title: string;
}

const MDLink = ({ children, href, title }: MDLnkProps) => {
	const label = (Array.isArray(children) ? children.join("") : String(children ?? "")).trim();
	// Only bare URLs are embedded: a labelled markdown link stays a link so the
	// author keeps control over what is inline in their message.
	const video = label === (href ?? "").trim() ? parseVideoUrl(href) : null;
	if (video) {
		return <VideoEmbed source={video} title={title} />;
	}

	return (
		<Typography
			variant={"body1"}
			component={RouterLink}
			to={href}
			title={title}
			sx={{
				fontWeight: 700,
				color: (theme) => theme.palette.text.primary,
				textDecoration: "none",
				"&:hover": { textDecoration: "underline" },
			}}
		>
			{children}
		</Typography>
	);
};

// mui-markdown leaves blockquotes unstyled, so a quoted reply reads as plain
// text. This mirrors the quote treatment inside the markdown editor
// (MarkdownField.css) so a quote looks the same while writing and after posting.
const MDBlockquote = ({ children }: { children?: ReactNode }) => {
	return (
		<Box
			component={"blockquote"}
			sx={{
				margin: 0,
				marginY: 1.5,
				paddingY: 0.75,
				paddingLeft: 2,
				paddingRight: 1,
				borderLeft: "3px solid",
				borderColor: "primary.main",
				borderRadius: "0 6px 6px 0",
				color: "text.secondary",
				backgroundColor: (theme) => alpha(theme.palette.text.primary, 0.12),
				// A nested quote inherits the already tinted surface above it, so it
				// adds no second tint and keeps only the marker bar.
				"& blockquote": { backgroundColor: "transparent" },
			}}
		>
			{children}
		</Box>
	);
};

const mdRenderOpts: Options = {
	// Stored wiki content contains inline HTML (e.g. <b>, <u>, <br />) which
	// must be rendered, not shown as literal text. Wiki editing requires
	// elevated permissions, so rendering moderator-provided markup is trusted.
	disableParsingRawHTML: false,
	overrides: {
		// p: {
		// 	props: {
		// 		color: "primary.contrastText",
		// 	},
		// },
		a: {
			component: MDLink,
		},
		img: {
			component: MDImg,
		},
		blockquote: {
			component: MDBlockquote,
		},
		h1: {
			props: {
				variant: "h3",
			},
		},
		h2: {
			props: {
				variant: "h3",
			},
		},
		h3: {
			props: {
				variant: "h3",
			},
		},
	},
};

export const MarkDownRenderer = ({
	bodyMd,
	minHeight,
	assetURL,
}: {
	bodyMd: string;
	assetURL: string;
	minHeight?: number;
}) => {
	const links = useMemo(() => {
		return renderLinks(bodyMd, assetURL)
			.trim()
			.split("\n")
			.map((v) => (v.startsWith("\\") ? v.slice(1) : v))
			.join("\n");
	}, [assetURL, bodyMd]);

	return (
		<Box
			sx={{
				paddingLeft: 2,
				paddingRight: 2,
				paddingBottom: 2,
				maxWidth: "100%",
				// Pasting a long url or embed snippet should wrap instead of
				// widening the page on narrow screens.
				overflowWrap: "anywhere",
				minHeight: minHeight,
			}}
		>
			<MuiMarkdown options={mdRenderOpts}>{links}</MuiMarkdown>
		</Box>
	);
};
