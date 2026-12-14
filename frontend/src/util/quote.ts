/** A quote is trimmed at this many characters so it cannot fill the whole reply editor. */
export const quoteBodyLimit = 1000;

const escapeMarkdown = (text: string) => text.replace(/([\\`*_[\]<>])/g, "\\$1");

export type QuoteTarget = {
	/** Display name of the quoted author. */
	author: string;
	/** Original markdown, quoted verbatim. */
	bodyMd: string;
	/** Short label for the link back to the quoted post, e.g. `#246`. */
	reference: string;
	/** Absolute path to the quoted post, anchor included. */
	url: string;
};

/**
 * Turns a message into a markdown blockquote with an attribution line linking
 * back to the quoted post, ready to be inserted into a reply editor.
 */
export const buildQuoteBlock = ({ author, bodyMd, reference, url }: QuoteTarget): string => {
	const name = author.trim() || "Anonymous";
	const body = bodyMd.trim();
	const excerpt = body.length > quoteBodyLimit ? `${body.slice(0, quoteBodyLimit).trimEnd()}…` : body;
	const quoted = excerpt
		.split("\n")
		.map((line) => (line.trim() === "" ? ">" : `> ${line}`))
		.join("\n");

	// The blank quote line keeps the attribution on its own line rather than
	// running into the quoted text as one paragraph.
	return `> **${escapeMarkdown(name)}** wrote ([${reference}](${url})):\n>\n${quoted}\n\n`;
};
