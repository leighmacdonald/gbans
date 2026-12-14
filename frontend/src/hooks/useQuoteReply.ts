import type { MDXEditorMethods } from "@mdxeditor/editor";
import { useCallback, useRef } from "react";
import { buildQuoteBlock, type QuoteTarget } from "../util/quote.ts";

/**
 * Wires a message list to a reply editor: `onQuote` inserts a blockquote for the
 * given message and scrolls `boxRef` into view. `editorRef` belongs on the reply
 * field only, so a quote never lands in an open edit box.
 */
export const useQuoteReply = <T>(toTarget: (item: T) => QuoteTarget) => {
	const editorRef = useRef<MDXEditorMethods | null>(null);
	const boxRef = useRef<HTMLDivElement | null>(null);
	// Callers pass an inline mapper, so keep the latest one without making
	// `onQuote` a new function on every render.
	const targetRef = useRef(toTarget);
	targetRef.current = toTarget;

	const onQuote = useCallback((item: T) => {
		editorRef.current?.insertMarkdown(buildQuoteBlock(targetRef.current(item)));
		// Focus without letting the browser scroll to the caret, so the container
		// below decides where the view lands.
		editorRef.current?.focus(undefined, { preventScroll: true });
		// The inserted quote grows the editor, so the scroll has to wait for the
		// render that measures the taller page.
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				boxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
			});
		});
	}, []);

	return { editorRef, boxRef, onQuote };
};
