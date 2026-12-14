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
import MenuItem from "@mui/material/MenuItem";
import { useCallback } from "react";
import { z } from "zod/v4";
import { useAppForm } from "../../contexts/formContext.tsx";
import { useUserFlashCtx } from "../../hooks/useUserFlashCtx.ts";
import type { Category, Forum } from "../../rpc/forum/v1/forum_pb.ts";
import { forumCreate, forumEdit } from "../../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { Permission } from "../../rpc/roles/v1/roles_pb.ts";
import { enumValues } from "../../util/lists.ts";
import { toTitleCase } from "../../util/strings.ts";

export const ForumForumEditorModal = NiceModal.create(
	({ forum, categories }: { forum?: Forum; categories?: Category[] }) => {
		const modal = useModal();
		const { sendError } = useUserFlashCtx();

		// Editing an existing forum must update it; only a new forum is created.
		const finish = useCallback(
			async (edited?: Forum) => {
				modal.resolve(edited);
				await modal.hide();
			},
			[modal],
		);

		const createMutation = useMutation(forumCreate, {
			onSuccess: async (resp) => {
				await finish(resp.forum);
			},
			onError: sendError,
		});

		const editMutation = useMutation(forumEdit, {
			onSuccess: async (resp) => {
				await finish(resp.forum);
			},
			onError: sendError,
		});

		const close = useCallback(async () => {
			modal.resolve(undefined);
			await modal.hide();
		}, [modal]);

		// The caller may not have loaded the categories yet, which used to throw.
		const categoryItems = categories ?? [];
		const matchingCategory = categoryItems.find((value) => value.forumCategoryId === forum?.forumCategoryId);
		const defaultCategory = matchingCategory?.forumCategoryId ?? categoryItems[0]?.forumCategoryId ?? 0;

		const form = useAppForm({
			formId: forum?.forumId ? `forum-${forum.forumId}` : "forum-create",
			onSubmit: async ({ value }) => {
				const payload = { ...value, ordering: Number(value.ordering) };
				if (forum?.forumId) {
					editMutation.mutate({ ...payload, forumId: forum.forumId });

					return;
				}

				createMutation.mutate(payload);
			},
			defaultValues: {
				forumCategoryId: defaultCategory,
				title: forum?.title ?? "",
				description: forum?.description ?? "",
				ordering: forum?.ordering ? String(forum?.ordering) : "0",
				requiredPermission: forum?.requiredPermission ?? Permission.FORUM_READ,
			},
		});

		return (
			<Dialog {...muiDialogV5(modal)} fullWidth maxWidth={"lg"}>
				<form
					onSubmit={async (e) => {
						e.preventDefault();
						e.stopPropagation();
						await form.handleSubmit();
					}}
				>
					<DialogTitle>Forum Editor</DialogTitle>

					{/* MUI drops the content's top padding when a DialogTitle precedes
					    it, and the content clips at its padding box, which cut the
					    floating label off the first field. */}
					<DialogContent>
						<Grid container spacing={3} sx={{ marginTop: 1 }}>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"forumCategoryId"}
									children={(field) => {
										return (
											<field.SelectForumCategoryField
												label={"Category"}
												helperText={"The category this forum is grouped under."}
												items={categoryItems}
												renderItem={(category) => {
													return (
														<MenuItem
															value={category.forumCategoryId}
															key={`cat-${category.forumCategoryId}`}
														>
															{category.title}
														</MenuItem>
													);
												}}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"title"}
									validators={{
										onChange: z
											.string()
											.min(2, "Title must be at least 2 characters")
											.max(256, "Maximum 256 characters"),
									}}
									children={(field) => {
										return (
											<field.TextField
												label={"Title"}
												helperText={
													"The board name, shown in the forum list (2-256 characters)."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"description"}
									validators={{
										// The server allows an empty description, so an
										// existing forum without one can still be edited.
										onChange: z.string().max(1024, "Maximum 1024 characters"),
									}}
									children={(field) => {
										return (
											<field.TextField
												label={"Description"}
												multiline
												minRows={4}
												maxRows={8}
												helperText={
													"Shown under the board name. Optional, up to 1024 characters."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ordering"}
									validators={{
										onChange: z.string().regex(/^\d+$/, "Order must be a non-negative number"),
									}}
									children={(field) => {
										return (
											<field.TextField
												label={"Order"}
												helperText={"Boards are listed by this number, lowest first."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"requiredPermission"}
									validators={{
										onChange: z.enum(Permission),
									}}
									children={(field) => {
										return (
											<field.SelectPermissionsField
												label={"Permissions Required"}
												helperText={
													"Players need this permission to read the forum and its threads."
												}
												items={enumValues(Permission)}
												renderItem={(pl) => {
													return (
														<MenuItem value={pl} key={`pl-${pl}`}>
															{toTitleCase(Permission[pl])}
														</MenuItem>
													);
												}}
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
	},
);
