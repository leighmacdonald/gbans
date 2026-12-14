import { useMutation } from "@connectrpc/connect-query";
import NiceModal, { muiDialogV5, useModal } from "@ebay/nice-modal-react";
import CloseIcon from "@mui/icons-material/Close";
import Button from "@mui/material/Button";
import ButtonGroup from "@mui/material/ButtonGroup";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Grid from "@mui/material/Grid";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useCallback } from "react";
import { z } from "zod/v4";
import { useAppForm } from "../../contexts/formContext.tsx";
import { useAuth } from "../../hooks/useAuth.ts";
import { useUserFlashCtx } from "../../hooks/useUserFlashCtx.ts";
import type { Forum } from "../../rpc/forum/v1/forum_pb.ts";
import { threadCreate } from "../../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { Permission } from "../../rpc/roles/v1/roles_pb.ts";
import { logErr } from "../../util/errors";
import { mdEditorRef } from "../form/field/MarkdownField.tsx";
import { ConfirmationModal } from "./ConfirmationModal.tsx";

export const ForumThreadCreatorModal = NiceModal.create(({ forum }: { forum: Forum }) => {
	const threadModal = useModal(ForumThreadCreatorModal);
	const confirmModal = useModal(ConfirmationModal);
	const { sendError } = useUserFlashCtx();
	const theme = useTheme();
	const modal = useModal();
	const fullScreen = useMediaQuery(theme.breakpoints.down("md"));
	const { hasPermission } = useAuth();

	const mutation = useMutation(threadCreate, {
		onSuccess: async (editedThread) => {
			modal.resolve(editedThread.thread);
			mdEditorRef.current?.setMarkdown("");
			await modal.hide();
		},
		onError: sendError,
	});

	const form = useAppForm({
		formId: `thread-create-${forum.forumId}`,
		onSubmit: async ({ value }) => {
			mutation.mutate({ ...value, forumId: forum.forumId });
		},
		defaultValues: {
			title: "",
			bodyMd: "",
			sticky: false,
			locked: false,
		},
	});

	// Closing resolves with undefined so the caller's `await show()` finishes
	// instead of hanging on a modal that will never submit.
	const closeModal = useCallback(async () => {
		modal.resolve(undefined);
		await threadModal.hide();
	}, [modal, threadModal]);

	const requestClose = useCallback(async () => {
		try {
			if (form.state.isDirty) {
				const confirmed = await confirmModal.show({
					title: "Cancel thread creation?",
					children: "All progress will be lost",
				});
				if (!confirmed) {
					return;
				}
			}

			await closeModal();
		} catch (e) {
			logErr(e);
		}
	}, [confirmModal, closeModal, form]);

	// MUI only raises this for Escape and backdrop clicks; both are close
	// requests, and ignoring Escape left the dialog with no way out.
	const onClose = useCallback(() => {
		void requestClose();
	}, [requestClose]);

	return (
		<Dialog
			{...muiDialogV5(threadModal)}
			fullWidth
			maxWidth={"lg"}
			closeAfterTransition={false}
			onClose={onClose}
			fullScreen={fullScreen}
		>
			<form
				onSubmit={async (e) => {
					e.preventDefault();
					e.stopPropagation();
					await form.handleSubmit();
				}}
			>
				<DialogTitle>Create New Thread</DialogTitle>
				<DialogContent>
					{/* MUI drops the content's top padding when a DialogTitle precedes
					    it, which clipped the floating label of the first field. */}
					<Grid container spacing={2} sx={{ marginTop: 1.5 }}>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								validators={{
									onChange: z.string().min(3),
								}}
								name={"title"}
								children={(field) => {
									return <field.TextField label={"Title"} />;
								}}
							/>
						</Grid>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								validators={{
									onChange: z.string().min(10),
								}}
								name={"bodyMd"}
								children={(field) => {
									return <field.MarkdownField label={"Message"} />;
								}}
							/>
						</Grid>
						<Grid size={{ xs: 6 }}>
							<form.AppField
								name={"sticky"}
								children={(field) => {
									return (
										<field.CheckboxField
											label={"Stickied"}
											disabled={!hasPermission(Permission.FORUM_EDIT)}
										/>
									);
								}}
							/>
						</Grid>
						<Grid size={{ xs: 6 }}>
							<form.AppField
								name={"locked"}
								children={(field) => {
									return (
										<field.CheckboxField
											label={"Locked"}
											disabled={!hasPermission(Permission.FORUM_EDIT)}
										/>
									);
								}}
							/>
						</Grid>
					</Grid>
				</DialogContent>
				<DialogActions>
					<Grid container>
						<Grid size={{ xs: 12 }}>
							<form.AppForm>
								<ButtonGroup>
									<Button
										key={"close-button"}
										color={"error"}
										startIcon={<CloseIcon />}
										onClick={requestClose}
									>
										Close
									</Button>
									<form.ResetButton />
									<form.SubmitButton />
								</ButtonGroup>
							</form.AppForm>
						</Grid>
					</Grid>
				</DialogActions>
			</form>
		</Dialog>
	);
});
