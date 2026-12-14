import type { Message } from "../../rpc/forum/v1/forum_pb.ts";

/** A quote is trimmed at this many characters so it cannot fill the whole reply editor. */
export const quoteBodyLimit = 1000;

const escapeMarkdown = (text: string) => text.replace(/([\\`*_[\]<>])/g, "\\$1");

/**
 * Turns a message into a markdown blockquote with an attribution line linking
 * back to the quoted post, ready to be inserted into the reply editor.
 */
export const buildQuoteBlock = (message: Message): string => {
	const name = message.personaName.trim() || String(message.sourceId);
	const body = message.bodyMd.trim();
	const excerpt = body.length > quoteBodyLimit ? `${body.slice(0, quoteBodyLimit).trimEnd()}…` : body;
	const quoted = excerpt
		.split("\n")
		.map((line) => (line.trim() === "" ? ">" : `> ${line}`))
		.join("\n");

	const anchor = `/forums/thread/${message.forumThreadId}#${message.forumMessageId}`;

	// The blank quote line keeps the attribution on its own line rather than
	// running into the quoted text as one paragraph.
	return `> **${escapeMarkdown(name)}** wrote ([#${message.forumMessageId}](${anchor})):\n>\n${quoted}\n\n`;
};
