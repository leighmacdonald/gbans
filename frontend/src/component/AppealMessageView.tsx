import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { useMutation } from "@connectrpc/connect-query";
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
import { type MouseEvent, useState } from "react";
import { z } from "zod/v4";
import { useAppForm } from "../contexts/formContext.tsx";
import type { AppealMessage } from "../rpc/ban/v1/appeal_pb.ts";
import { editAppealMessage } from "../rpc/ban/v1/appeal-AppealService_connectquery.ts";
import { avatarHashToURL } from "../util/strings.ts";
import { MarkDownRenderer } from "./MarkdownRenderer";

interface AppealMessageViewProps {
	message: AppealMessage;
	assetURL: string;
	onDelete: (reportMessageId: string) => void;
	/** Absent when the viewer has no reply box to quote into. */
	onQuote?: (message: AppealMessage) => void;
}

export const AppealMessageView = ({ message, onDelete, onQuote, assetURL }: AppealMessageViewProps) => {
	const theme = useTheme();
	const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
	const open = Boolean(anchorEl);
	const [editing, setEditing] = useState<boolean>(false);
	const [deleted, setDeleted] = useState<boolean>(false);
	// const queryClient = useQueryClient();

	const handleClick = (event: MouseEvent<HTMLElement>) => {
		setAnchorEl(event.currentTarget);
	};

	const handleClose = () => {
		setAnchorEl(null);
	};

	const mutation = useMutation(editAppealMessage);
	// {
	// 	mutationKey: ["banSteam"],
	// 	mutationFn: async (values: { body_md: string }) => {
	// 		const ac = new AbortController();
	// 		const msg = await apiUpdateBanMessage(message.ban_message_id, values.body_md, ac.signal);
	//
	// 		queryClient.setQueryData(["banMessages", { ban_id: message.ban_id }], (prev: BanAppealMessage[]) => {
	// 			return prev.map((m) => (m.ban_message_id === message.ban_message_id ? msg : m));
	// 		});
	// 		mdEditorRef.current?.setMarkdown("");
	// 		setEditing(false);
	// 	},
	// });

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

	if (deleted) {
		return null;
	}

	if (editing) {
		return (
			<Box component={Paper} sx={{ padding: 1, paddingBottom: 2 }}>
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						e.stopPropagation();
						await form.handleSubmit();
					}}
				>
					<Grid container spacing={2}>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								validators={{
									onChange: z.string().min(4).max(50_000, "Maximum 50000 characters"),
								}}
								name={"bodyMd"}
								children={(field) => {
									return <field.MarkdownField label={"Message"} />;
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
				</form>
			</Box>
		);
	} else {
		const d1 = formatDistance(timestampDate(message.createdOn as Timestamp), new Date(), {
			addSuffix: true,
		});
		return (
			<Card elevation={1} id={`msg-${message.banMessageId}`}>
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
						onClick={() => {
							onDelete(message.banMessageId);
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
