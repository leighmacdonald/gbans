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
import { useCallback } from "react";
import { z } from "zod/v4";
import { useAppForm } from "../../contexts/formContext.tsx";
import { useUserFlashCtx } from "../../hooks/useUserFlashCtx.ts";
import type { Category } from "../../rpc/forum/v1/forum_pb.ts";
import { categoryCreate, categoryEdit } from "../../rpc/forum/v1/forum-ForumService_connectquery.ts";

const categorySchema = z.object({
	title: z.string().min(2, "Title must be at least 2 characters").max(256, "Maximum 256 characters"),
	description: z.string().min(2, "Description must be at least 2 characters").max(1024, "Maximum 1024 characters"),
	ordering: z.string().regex(/^\d+$/, "Ordering must be a non-negative number"),
});

// interface ForumCategoryEditorProps {
//     initial_forum_category_id?: number;
// }

// const validationSchema = yup.object({
//     title: titleFieldValidator
// });

export const ForumCategoryEditorModal = NiceModal.create(({ category }: { category?: Category }) => {
	const modal = useModal();
	const { sendError } = useUserFlashCtx();

	// Resolve so the caller's `await show()` finishes when nothing is saved.
	const close = useCallback(async () => {
		modal.resolve(undefined);
		await modal.hide();
	}, [modal]);

	const createMutation = useMutation(categoryCreate, {
		onSuccess: async (resp) => {
			modal.resolve(resp.category);
			await modal.hide();
		},
		onError: sendError,
	});

	const editMutation = useMutation(categoryEdit, {
		onSuccess: async (resp) => {
			modal.resolve(resp.category);
			await modal.hide();
		},
		onError: sendError,
	});

	const form = useAppForm({
		formId: category?.forumCategoryId ? `forum-category-${category.forumCategoryId}` : "forum-category-create",
		onSubmit: async ({ value }) => {
			if (category) {
				editMutation.mutate({
					...value,
					ordering: Number(value.ordering),
					forumCategoryId: category.forumCategoryId,
				});
			} else {
				createMutation.mutate({ ...value, ordering: Number(value.ordering) });
			}
		},
		defaultValues: {
			title: category?.title ?? "",
			description: category?.description ?? "",
			ordering: category?.ordering ? String(category.ordering) : "1",
		},
		validators: {
			onBlur: categorySchema,
			onSubmit: categorySchema,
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
				<DialogTitle>Category Editor</DialogTitle>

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
											helperText={"The category heading shown above its forums."}
										/>
									);
								}}
							/>
						</Grid>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								name={"description"}
								children={(field) => {
									return (
										<field.TextField
											label={"Description"}
											multiline
											minRows={4}
											maxRows={8}
											helperText={"Optional summary shown under the category heading."}
										/>
									);
								}}
							/>
						</Grid>
						<Grid size={{ xs: 12 }}>
							<form.AppField
								name={"ordering"}
								children={(field) => {
									return (
										<field.NumberField
											label={"Order"}
											helperText={"Categories are listed by this number, lowest first."}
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
});
