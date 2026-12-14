import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useMutation } from "@connectrpc/connect-query";
import type { MDXEditorMethods } from "@mdxeditor/editor";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import ButtonGroup from "@mui/material/ButtonGroup";
import Card from "@mui/material/Card";
import CardHeader from "@mui/material/CardHeader";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import { useTheme } from "@mui/material/styles";
import Typography from "@mui/material/Typography";
import { formatDistance } from "date-fns";
import { type MouseEvent, useRef, useState } from "react";
import { z } from "zod/v4";
import { useAppForm } from "../contexts/formContext.tsx";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import type { ReportMessage } from "../rpc/ban/v1/report_pb.ts";
import { reportMessageDelete, reportMessageEdit } from "../rpc/ban/v1/report-ReportService_connectquery.ts";
import { avatarHashToURL } from "../util/strings.ts";
import { MarkDownRenderer } from "./MarkdownRenderer";

export interface ReportMessageViewProps {
	message: ReportMessage;
	assetURL: string;
	/** Absent when the viewer has no reply box to quote into. */
	onQuote?: (message: ReportMessage) => void;
}

export const ReportMessageView = ({ message, assetURL, onQuote }: ReportMessageViewProps) => {
	const theme = useTheme();
	const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
	const open = Boolean(anchorEl);
	const { sendFlash, sendError } = useUserFlashCtx();

	const [editing, setEditing] = useState<boolean>(false);
	const [deleted, setDeleted] = useState<boolean>(false);
	// This edit box must not share the reply editor's handle.
	const editEditorRef = useRef<MDXEditorMethods | null>(null);

	const deleteMessageMutation = useMutation(reportMessageDelete, {
		onSuccess: () => {
			// queryClient.setQueryData(
			// 	reportMessagesQueryOptions(message.reportId).queryKey,
			// 	(messages: ReportMessage[]) => (messages ?? []).filter((m) => m.report_message_id !== message_id),
			// );
			sendFlash("success", "Deleted message successfully");
		},
		onError: sendError,
	});

	const onDelete = async (reportMessageId: number) => {
		deleteMessageMutation.mutate({ reportMessageId });
	};

	const mutation = useMutation(reportMessageEdit, {
		onSuccess: () => {
			// queryClient.setQueryData(
			// 	reportMessagesQueryOptions(message.report_id).queryKey,
			// 	(msgs: ReportMessage[]) => {
			// 		return msgs.map((m) => {
			// 			return m.report_message_id === msg.report_message_id ? msg : m;
			// 		});
			// 	},
			// );
			editEditorRef.current?.setMarkdown("");
			setEditing(false);
			sendFlash("success", "Edited message successfully");
		},
		onError: sendError,
	});

	const form = useAppForm({
		onSubmit: async ({ value }) => {
			mutation.mutate({
				bodyMd: value.bodyMd,
			});
		},
		defaultValues: {
			bodyMd: message.messageMd,
		},
	});

	const handleClick = (event: MouseEvent<HTMLElement>) => {
		setAnchorEl(event.currentTarget);
	};

	const handleClose = () => {
		setAnchorEl(null);
	};

	if (deleted) {
		return;
	}

	if (editing) {
		return (
			<form
				onSubmit={async (e) => {
					e.preventDefault();
					e.stopPropagation();
					await form.handleSubmit();
				}}
			>
				<Paper component={Box} sx={{ padding: 2 }}>
					<Grid container spacing={2}>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								name={"bodyMd"}
								validators={{
									onChange: z.string().min(3).max(50_000, "Maximum 50000 characters"),
								}}
								children={(field) => {
									return <field.MarkdownField label={"Message"} editorRef={editEditorRef} />;
								}}
							/>
						</Grid>
						<Grid size={{ xs: 12 }}>
							<form.AppForm>
								<ButtonGroup>
									<form.ResetButton />
									<form.SubmitButton />
								</ButtonGroup>
							</form.AppForm>
						</Grid>
					</Grid>
				</Paper>
			</form>
		);
	} else {
		const d1 = formatDistance(message.createdOn ? timestampDate(message.createdOn) : new Date(), new Date(), {
			addSuffix: true,
		});
		return (
			<Card elevation={1} id={`msg-${message.reportMessageId}`}>
				<CardHeader
					sx={{
						backgroundColor: theme.palette.background.paper,
					}}
					avatar={
						<Avatar aria-label="Avatar" src={avatarHashToURL(message.avatarHash)}>
							?
						</Avatar>
					}
					action={
						<IconButton aria-label="Actions" onClick={handleClick}>
							<MoreVertIcon />
						</IconButton>
					}
					title={message.personaName}
					subheader={d1}
				/>

				{message.anonPersonaName !== "" && (
					<Box
						sx={{
							display: "flex",
							alignItems: "center",
							gap: 1,
							paddingX: 2,
							paddingBottom: 1,
						}}
					>
						<Avatar sx={{ width: 20, height: 20 }} src={avatarHashToURL(message.anonAvatarHash)}>
							?
						</Avatar>
						<Typography variant="caption" color="text.secondary">
							Appears publicly as <strong>{message.anonPersonaName}</strong>
						</Typography>
					</Box>
				)}

				<MarkDownRenderer bodyMd={message.messageMd} assetURL={assetURL} />

				<Menu
					anchorEl={anchorEl}
					id="message-menu"
					open={open}
					onClose={handleClose}
					onClick={handleClose}
					slotProps={{
						paper: {
							elevation: 0,
							sx: {
								overflow: "visible",
								filter: "drop-shadow(0px 2px 8px rgba(0,0,0,0.32))",
								mt: 1.5,
								"& .MuiAvatar-root": {
									width: 32,
									height: 32,
									ml: -0.5,
									mr: 1,
								},
								"&:before": {
									content: '""',
									display: "block",
									position: "absolute",
									top: 0,
									right: 14,
									width: 10,
									height: 10,
									bgcolor: "background.paper",
									transform: "translateY(-50%) rotate(45deg)",
									zIndex: 0,
								},
							},
						},
					}}
					transformOrigin={{ horizontal: "right", vertical: "top" }}
					anchorOrigin={{ horizontal: "right", vertical: "bottom" }}
				>
					{onQuote && (
						<MenuItem
							onClick={() => {
								onQuote(message);
							}}
						>
							Quote
						</MenuItem>
					)}
					<MenuItem
						onClick={() => {
							setEditing(true);
						}}
					>
						Edit
					</MenuItem>
					<MenuItem
						onClick={async () => {
							await onDelete(message.reportMessageId);
							setDeleted(true);
						}}
					>
						Delete
					</MenuItem>
				</Menu>
			</Card>
		);
	}
};
