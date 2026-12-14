import { create } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import { createConnectQueryKey } from "@connectrpc/connect-query";
import {
	AdmonitionDirectiveDescriptor,
	BlockTypeSelect,
	BoldItalicUnderlineToggles,
	CodeToggle,
	CreateLink,
	codeBlockPlugin,
	directivesPlugin,
	frontmatterPlugin,
	headingsPlugin,
	InsertImage,
	InsertTable,
	InsertThematicBreak,
	imagePlugin,
	ListsToggle,
	linkDialogPlugin,
	linkPlugin,
	listsPlugin,
	MDXEditor,
	type MDXEditorMethods,
	quotePlugin,
	tablePlugin,
	thematicBreakPlugin,
	toolbarPlugin,
	UndoRedo,
} from "@mdxeditor/editor";
import FormHelperText from "@mui/material/FormHelperText";
import Stack from "@mui/material/Stack";
import { useTheme } from "@mui/material/styles";
import type { TextFieldProps } from "@mui/material/TextField";
import { useSelector } from "@tanstack/react-form";
import { createRef, type RefObject, useCallback, useMemo } from "react";
import { useFieldContext } from "../../../contexts/formContext.tsx";
import { useUserFlashCtx } from "../../../hooks/useUserFlashCtx.ts";
import { AssetService, CreateRequestSchema } from "../../../rpc/asset/v1/asset_pb.ts";
import { finalTransport, queryClient } from "../../../transport.ts";
import { logErr } from "../../../util/errors.ts";
import { assetURL } from "../../../util/strings.ts";
import { renderHelpText } from "./renderHelpText.ts";
// The mdxeditor stylesheet must load before ours: both target the same elements
// with equal specificity, so ours needs to win the cascade to theme the editor.
import "@mdxeditor/editor/style.css";
import "./MarkdownField.css";

export type MDBodyFieldProps = {
	fileUpload?: boolean;
	minHeight?: number;
	rows?: number;
	label: string;
	placeholder?: string;
	/**
	 * Keeps this editor's handle separate from the shared `mdEditorRef`, so a
	 * caller can insert text into one editor while another is open on the page.
	 */
	editorRef?: RefObject<MDXEditorMethods | null>;
} & TextFieldProps;

const assetClient = createClient(AssetService, finalTransport);

const imageUploadHandler = async (media: File) => {
	const resp = await queryClient.fetchQuery({
		queryKey: createConnectQueryKey({ schema: AssetService, transport: finalTransport, cardinality: "finite" }),
		queryFn: async () => {
			return await assetClient.create(
				create(CreateRequestSchema, { name: media.name, contents: await media.bytes() }),
			);
		},
	});

	if (!resp.asset) {
		throw "Unable to create asset";
	}

	return assetURL(resp.asset);
};

/**
 * Should be used to call the markdown editor methods. Mostly useful for clearing the current value after
 * a successful form submission.
 */
// eslint-disable-next-line react-refresh/only-export-components
export const mdEditorRef = createRef<MDXEditorMethods>();

/**
 * Uses MDXEditor for Markdown formatting wysiwyg editing. https://mdxeditor.dev/editor/docs/getting-started
 *
 * To clear it after a successful submission: mdEditorRef.current?.setMarkdown('');
 *
 */
export const MarkdownField = (props: MDBodyFieldProps) => {
	const field = useFieldContext<string>();
	const errors = useSelector(field.store, (state) => state.meta.errors);

	const { sendFlash } = useUserFlashCtx();
	const theme = useTheme();

	const onError = useCallback(
		(payload: { error: string; source: string }) => {
			logErr(payload);
			sendFlash("error", payload.error);
		},
		[sendFlash],
	);

	const classes = useMemo(() => {
		return theme.mode === "dark"
			? "dark-theme md-editor dark-editor mdxeditor-root-contenteditable-dark"
			: "md-editor light-editor mdxeditor-root-contenteditable-light";
	}, [theme.mode]);

	const errInfo = useMemo(() => {
		return (
			<FormHelperText error={errors.length > 0}>
				{renderHelpText(errors, "Editor supports markdown only, no bbcode or html tags.")}
			</FormHelperText>
		);
	}, [errors]);

	const toolbarStyle = useMemo(() => {
		const primary = theme.palette.primary;
		const rules = [
			`.mdxeditor-toolbar { background-color: ${primary.main} !important; }`,
			// The block-type (heading) dropdown is portaled outside the toolbar,
			// so give it the same background as the toolbar with white text to
			// match the toolbar buttons, instead of the editor's base page bg.
			`.mdxeditor-toolbar [role="combobox"] { color: #fff !important; }`,
			`.mdxeditor-select-content { background-color: ${primary.main} !important; color: #fff !important; }`,
			// The quote bar is the theme accent, so quoted blocks read as quoted at a
			// glance instead of relying on the background tint alone.
			`.md-content-editable blockquote { border-inline-start-color: ${primary.main} !important; }`,
			`.mdxeditor-select-content [data-highlighted], .mdxeditor-select-content [data-state="checked"] { background-color: ${primary.dark} !important; color: #fff !important; }`,
		];
		if (theme.mode === "light") {
			const tc = theme.palette.primary.contrastText;
			rules.push(
				`.mdxeditor-toolbar button:not([data-disabled]) { color: ${tc} !important; }`,
				`.mdxeditor-toolbar button:not([data-disabled]) svg { color: ${tc} !important; }`,
				`.mdxeditor-toolbar button:hover:not([data-disabled]) { background-color: ${primary.dark} !important; }`,
			);
		}

		return rules.join("\n");
	}, [theme]);

	// 	TODO  <Sentry.ErrorBoundary showDialog={true} fallback={errorDialog}>
	return (
		<>
			<style>{toolbarStyle}</style>
			<MDXEditor
				contentEditableClassName={"md-content-editable"}
				className={classes}
				autoFocus={true}
				markdown={field.state.value}
				placeholder={props.placeholder ?? "Message (Min length: 10 characters)"}
				plugins={[
					toolbarPlugin({
						toolbarContents: () => (
							<Stack direction={"row"}>
								<UndoRedo />
								<BlockTypeSelect />
								<BoldItalicUnderlineToggles />
								<CodeToggle />
								<CreateLink />
								<InsertImage />
								<InsertTable />
								<InsertThematicBreak />
								<ListsToggle />
							</Stack>
						),
					}),
					listsPlugin(),
					quotePlugin(),
					headingsPlugin(),
					linkPlugin(),
					linkDialogPlugin(),
					imagePlugin({ imageUploadHandler }), // TODO custom MUI image selector
					tablePlugin(),
					thematicBreakPlugin(),
					frontmatterPlugin(),
					codeBlockPlugin({ defaultCodeBlockLanguage: "txt" }),
					directivesPlugin({
						directiveDescriptors: [AdmonitionDirectiveDescriptor],
					}),
					// https://github.com/mdx-editor/editor/issues/491
					// markdownShortcutPlugin()
				]}
				onError={onError}
				onChange={(v) => {
					field.setValue(v);
				}}
				ref={props.editorRef ?? mdEditorRef}
			/>
			{errInfo}
			{/*</Sentry.ErrorBoundary>*/}
		</>
	);
};

export default MarkdownField;
