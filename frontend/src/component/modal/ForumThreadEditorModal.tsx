import { createConnectQueryKey, useMutation, useTransport } from "@connectrpc/connect-query";
import NiceModal, { muiDialogV5, useModal } from "@ebay/nice-modal-react";
import CloseIcon from "@mui/icons-material/Close";
import Button from "@mui/material/Button";
import ButtonGroup from "@mui/material/ButtonGroup";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Grid from "@mui/material/Grid";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { z } from "zod/v4";
import { useAppForm } from "../../contexts/formContext.tsx";
import { useUserFlashCtx } from "../../hooks/useUserFlashCtx.ts";
import { ForumService, type Thread } from "../../rpc/forum/v1/forum_pb.ts";
import { threadDelete, threadEdit } from "../../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { logErr } from "../../util/errors";
import { ConfirmationModal } from "./ConfirmationModal.tsx";

export const ForumThreadEditorModal = NiceModal.create(({ thread }: { thread: Thread }) => {
	const modal = useModal();
	const confirmModal = useModal(ConfirmationModal);
	const { sendFlash, sendError } = useUserFlashCtx();
	const queryClient = useQueryClient();
	const transport = useTransport();

	const deleteMutation = useMutation(threadDelete, {
		onSuccess: () => {
			sendFlash("success", "Deleted thread successfully");
		},
		onError: (err) => {
			logErr(err);
		},
	});

	// Resolve so the caller's `await show()` finishes when nothing is saved.
	const close = useCallback(async () => {
		modal.resolve(undefined);
		await modal.hide();
	}, [modal]);

	const onDelete = useCallback(async () => {
		try {
			const confirmed = await confirmModal.show({
				title: "Confirm Thread Deletion",
				children: "All messages will be deleted",
			});
			if (confirmed) {
				await confirmModal.hide();
				await deleteMutation.mutateAsync({ forumThreadId: thread.forumThreadId });
				thread.forumThreadId = 0;
				modal.resolve(thread);
				await modal.hide();
			} else {
				await confirmModal.hide();
			}
		} catch (e) {
			logErr(e);
		}
	}, [confirmModal, modal, thread, deleteMutation.mutateAsync]);

	const mutation = useMutation(threadEdit, {
		onSuccess: async (resp) => {
			modal.resolve(resp.thread);
			queryClient.invalidateQueries({
				queryKey: createConnectQueryKey({
					schema: ForumService.method.thread,
					cardinality: "finite",
					transport,
					input: { forumThreadId: thread.forumThreadId },
				}),
			});
			await modal.hide();
		},
		onError: sendError,
	});

	const form = useAppForm({
		formId: `thread-${thread.forumThreadId}`,
		onSubmit: async ({ value }) => {
			mutation.mutate({ ...value, forumThreadId: thread.forumThreadId });
		},
		defaultValues: {
			title: thread.title,
			sticky: thread.sticky,
			locked: thread.locked,
		},
		validators: {
			onBlur: z.object({
				title: z.string().min(2, "Title must be at least 2 characters").max(256, "Maximum 256 characters"),
				sticky: z.boolean(),
				locked: z.boolean(),
			}),
			onSubmit: z.object({
				title: z.string().min(2, "Title must be at least 2 characters").max(256, "Maximum 256 characters"),
				sticky: z.boolean(),
				locked: z.boolean(),
			}),
		},
	});

	return (
		<Dialog {...muiDialogV5(modal)} fullWidth>
			<form
				onSubmit={async (e) => {
					e.preventDefault();
					e.stopPropagation();
					await form.handleSubmit();
				}}
			>
				<DialogTitle>{`Edit Thread #${thread.forumThreadId}`}</DialogTitle>

				<DialogContent>
					{/* MUI drops the content's top padding when a DialogTitle precedes
					    it, which clipped the floating label of the first field. */}
					<Grid container spacing={3} sx={{ marginTop: 1 }}>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								name={"title"}
								children={(field) => {
									return (
										<field.TextField
											label={"Title"}
											helperText={
												"Shown at the top of the thread and in the forum's thread list (2-256 characters)."
											}
										/>
									);
								}}
							/>
						</Grid>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								name={"sticky"}
								children={(field) => {
									return (
										<field.CheckboxField
											label={"Stickied"}
											helperText={
												"Pins the thread to the top of the forum, above the regular threads."
											}
										/>
									);
								}}
							/>
						</Grid>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								name={"locked"}
								children={(field) => {
									return (
										<field.CheckboxField
											label={"Locked"}
											helperText={
												"Stops new replies. Forum editors can still post in a locked thread."
											}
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
										onClick={close}
									>
										Close
									</Button>
									<form.ClearButton onClick={onDelete} />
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
