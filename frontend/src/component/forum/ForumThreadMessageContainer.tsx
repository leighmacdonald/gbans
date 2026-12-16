import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useMutation } from "@connectrpc/connect-query";
import type { MDXEditorMethods } from "@mdxeditor/editor";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import DeleteForeverIcon from "@mui/icons-material/DeleteForever";
import EditIcon from "@mui/icons-material/Edit";
import FormatQuoteIcon from "@mui/icons-material/FormatQuote";
import Box from "@mui/material/Box";
import ButtonGroup from "@mui/material/ButtonGroup";
import Divider from "@mui/material/Divider";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import { useTheme } from "@mui/material/styles";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useMemo, useRef, useState } from "react";
import { z } from "zod/v4";
import { useAppForm } from "../../contexts/formContext.tsx";
import { useAuth } from "../../hooks/useAuth.ts";
import { useUserFlashCtx } from "../../hooks/useUserFlashCtx.ts";
import type { Message } from "../../rpc/forum/v1/forum_pb.ts";
import { threadReplyEdit } from "../../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { Permission } from "../../rpc/roles/v1/roles_pb.ts";
import { avatarHashToURL } from "../../util/strings.ts";
import { renderTimeDistance, renderTimestamp } from "../../util/time.ts";
import { MarkDownRenderer } from "../MarkdownRenderer.tsx";
import RouterLink from "../RouterLink.tsx";
import { ForumAvatar } from "./ForumAvatar.tsx";
import { ForumRowLink } from "./ForumRowLink.tsx";

export const ThreadMessageContainer = ({
	message,
	onDelete,
	onSave,
	onQuote,
	assetURL,
}: {
	message: Message;
	onDelete: (message: Message) => Promise<void>;
	onSave: (message: Message) => Promise<void>;
	/** Absent when the viewer cannot reply, which also hides the quote button. */
	onQuote?: (message: Message) => void;
	isFirstMessage: boolean;
	assetURL: string;
}) => {
	const [edit, setEdit] = useState(false);
	// This edit box must not share the reply editor's handle.
	const editEditorRef = useRef<MDXEditorMethods | null>(null);
	const { hasPermission, profile } = useAuth();
	const { sendError } = useUserFlashCtx();
	const theme = useTheme();

	const editable = useMemo(() => {
		return profile.steamId === message.sourceId || hasPermission(Permission.FORUM_EDIT);
	}, [hasPermission, message.sourceId, profile.steamId]);

	const mutation = useMutation(threadReplyEdit, {
		onSuccess: async (data) => {
			if (!data.message) {
				return;
			}
			editEditorRef.current?.setMarkdown("");
			setEdit(false);
			await onSave(data.message);
		},
		onError: sendError,
	});

	// A message counts as edited only when it was saved again after posting.
	// Compared explicitly: date-fns/fp's isAfter takes its arguments reversed.
	const edited = useMemo(() => {
		if (!message.createdOn || !message.updatedOn) {
			return false;
		}

		return timestampDate(message.updatedOn).getTime() > timestampDate(message.createdOn).getTime();
	}, [message.createdOn, message.updatedOn]);

	const form = useAppForm({
		onSubmit: async ({ value }) => {
			mutation.mutate({
				forumMessageId: message.forumMessageId,
				bodyMd: value.bodyMd ?? "",
			});
		},
		defaultValues: {
			bodyMd: message.bodyMd,
		},
	});

	return (
		<Paper elevation={1} id={`${message.forumMessageId}`}>
			<Grid container>
				<Grid
					size={{ xs: 12, sm: 3, md: 2 }}
					sx={{
						padding: 2,
						backgroundColor: theme.palette.background.paper,
					}}
				>
					<Stack
						direction={{ xs: "row", sm: "column" }}
						spacing={{ xs: 1.5, sm: 0 }}
						sx={{
							alignItems: { xs: "center", sm: "center" },
							minWidth: 0,
						}}
					>
						<ForumAvatar
							alt={message.personaName}
							online={message.online}
							src={avatarHashToURL(message.avatarHash, "medium")}
						/>

						<Stack sx={{ alignItems: { xs: "flex-start", sm: "center" }, minWidth: 0 }}>
							<ForumRowLink
								label={message.personaName}
								to={`/profile/${message.sourceId}`}
								align={"center"}
							/>

							<Stack
								spacing={0.25}
								sx={{ alignItems: { xs: "flex-start", sm: "center" }, marginTop: { xs: 0.25, sm: 1 } }}
							>
								<Tooltip title={renderTimestamp(message.createdOn)}>
									<Stack
										direction={"row"}
										spacing={0.5}
										sx={{ alignItems: "center", color: "text.secondary" }}
									>
										<AccessTimeIcon sx={{ fontSize: 14 }} />
										<Typography variant={"caption"} noWrap>
											{message.createdOn
												? renderTimeDistance(timestampDate(message.createdOn))
												: ""}
										</Typography>
									</Stack>
								</Tooltip>
								{edited && message.updatedOn && (
									<Typography variant={"caption"} color={"text.secondary"} noWrap>
										{`Edited ${renderTimeDistance(timestampDate(message.updatedOn))}`}
									</Typography>
								)}
							</Stack>
						</Stack>
					</Stack>
				</Grid>
				<Grid size={{ xs: 12, sm: 9, md: 10 }}>
					{edit ? (
						<form
							onSubmit={async (e) => {
								e.preventDefault();
								e.stopPropagation();
								await form.handleSubmit();
							}}
						>
							<Stack
								sx={{
									padding: 1,
								}}
							>
								<form.AppField
									name={"bodyMd"}
									validators={{
										onChange: z.string().min(4).max(50_000, "Maximum 50000 characters"),
									}}
									children={(field) => {
										return (
											<field.MarkdownField
												label={"Message (Markdown)"}
												editorRef={editEditorRef}
											/>
										);
									}}
								/>
								<form.AppForm>
									<ButtonGroup>
										<form.ResetButton />
										<form.SubmitButton />
									</ButtonGroup>
								</form.AppForm>
							</Stack>
						</form>
					) : (
						<Box>
							<Grid container direction="row">
								<Grid size={{ xs: 12 }}>
									<Stack
										direction="row"
										sx={{
											justifyContent: "end",
											alignItems: "center",
										}}
									>
										<IconButton
											color={"error"}
											onClick={async () => {
												await onDelete(message);
											}}
										>
											<DeleteForeverIcon />
										</IconButton>
										{editable && (
											<IconButton
												title={"Edit Post"}
												color={"secondary"}
												size={"small"}
												onClick={() => {
													setEdit(true);
												}}
											>
												<EditIcon />
											</IconButton>
										)}
										{onQuote && (
											<Tooltip title={"Quote reply"}>
												<IconButton
													aria-label={"Quote reply"}
													size={"small"}
													color={"primary"}
													onClick={() => {
														onQuote(message);
													}}
												>
													<FormatQuoteIcon fontSize={"small"} />
												</IconButton>
											</Tooltip>
										)}
										<Typography
											component={RouterLink}
											variant={"body2"}
											to={`#${message.forumMessageId}`}
											sx={{
												padding: 1,
												textAlign: "right",
												color: (theme) => theme.palette.text.primary,
											}}
										>
											{`#${message.forumMessageId}`}
										</Typography>
									</Stack>
								</Grid>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<MarkDownRenderer bodyMd={message.bodyMd} assetURL={assetURL} />

								{message.signature !== "" && (
									<>
										<Divider />
										<MarkDownRenderer bodyMd={message.signature} assetURL={assetURL} />
									</>
								)}
							</Grid>
						</Box>
					)}
				</Grid>
			</Grid>
		</Paper>
	);
};
