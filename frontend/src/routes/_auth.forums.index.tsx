import { useQuery } from "@connectrpc/connect-query";
import NiceModal from "@ebay/nice-modal-react";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import CategoryIcon from "@mui/icons-material/Category";
import ChatIcon from "@mui/icons-material/Chat";
import ConstructionIcon from "@mui/icons-material/Construction";
import ForumIcon from "@mui/icons-material/Forum";
import Person2Icon from "@mui/icons-material/Person2";
import Avatar from "@mui/material/Avatar";
import Button from "@mui/material/Button";
import Grid from "@mui/material/Grid";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { ContainerWithHeader } from "../component/ContainerWithHeader.tsx";
import { ContainerWithHeaderAndButtons } from "../component/ContainerWithHeaderAndButtons.tsx";
import { ForumRecentMessageActivity } from "../component/forum/ForumRecentmessageActivity.tsx";
import { ForumRecentUserActivity } from "../component/forum/ForumRecentUserActivity.tsx";
import { ForumRowLink } from "../component/forum/ForumRowLink.tsx";
import { VCenteredElement } from "../component/Heading.tsx";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { ForumCategoryEditorModal } from "../component/modal/ForumCategoryEditorModal.tsx";
import { ForumForumEditorModal } from "../component/modal/ForumForumEditorModal.tsx";
import RouterLink from "../component/RouterLink.tsx";
import { VCenterBox } from "../component/VCenterBox.tsx";
import { useAuth } from "../hooks/useAuth.ts";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import type { Category } from "../rpc/forum/v1/forum_pb.ts";
import { overview } from "../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { logErr } from "../util/errors.ts";
import { avatarHashToURL, humanCount } from "../util/strings.ts";
import { renderTimestamp } from "../util/time.ts";

export const Route = createFileRoute("/_auth/forums/")({
	component: ForumOverview,
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Forums", description: "Community forums." }),
	}),
});

const CategoryBlock = ({ category }: { category: Category }) => {
	const { hasPermission } = useAuth();

	const onEdit = useCallback(async () => {
		try {
			await NiceModal.show(ForumCategoryEditorModal, {
				category,
			});
		} catch (e) {
			logErr(e);
		}
	}, [category]);

	const buttons = useMemo(() => {
		return hasPermission(Permission.FORUM_EDIT)
			? [
					<Button
						size={"small"}
						variant={"contained"}
						color={"warning"}
						key={`cat-edit-${category.forumCategoryId}`}
						startIcon={<ConstructionIcon />}
						onClick={onEdit}
					>
						Edit
					</Button>,
				]
			: [];
	}, [category.forumCategoryId, hasPermission, onEdit]);

	return (
		<ContainerWithHeaderAndButtons
			title={category.title}
			iconLeft={<CategoryIcon />}
			buttons={buttons}
			padding={1.5}
		>
			<Stack spacing={1} sx={{ width: "100%" }}>
				{category.description !== "" && <Typography>{category.description}</Typography>}
				{category.forums.map((f) => {
					return (
						<Grid
							container
							key={`forum-${f.forumId}`}
							spacing={1}
							sx={{
								"&:hover": {
									backgroundColor: (theme) => theme.palette.background.default,
								},
							}}
						>
							<Grid
								size={{ xs: 12, sm: 5 }}
								sx={{
									margin: 0,
								}}
							>
								<VCenterBox justify={"left"}>
									<Stack direction={"row"} spacing={1} sx={{ minWidth: 0, width: "100%" }}>
										<VCenteredElement icon={<ChatIcon />} />

										<Stack sx={{ minWidth: 0 }}>
											<VCenterBox>
												<ForumRowLink label={f.title} to={`/forums/${f.forumId}`} />
											</VCenterBox>
											<VCenterBox>
												<Typography variant={"body2"}>{f.description}</Typography>
											</VCenterBox>
										</Stack>
									</Stack>
								</VCenterBox>
							</Grid>
							<Grid size={{ xs: 12, sm: 2 }}>
								<Stack direction={"row"} spacing={1}>
									<Stack>
										<Typography variant={"body2"} align={"left"}>
											Threads
										</Typography>
										<Typography variant={"body1"} align={"center"}>
											{humanCount(f.countThreads)}
										</Typography>
									</Stack>
									<Stack>
										<Typography variant={"body2"}>Messages</Typography>
										<Typography variant={"body1"} align={"center"}>
											{humanCount(f.countMessages)}
										</Typography>
									</Stack>
								</Stack>
							</Grid>
							<Grid size={{ xs: 12, sm: 5 }}>
								{f.recentForumThreadId && f.recentForumThreadId > 0 ? (
									<Stack direction={"row"} spacing={2} sx={{ minWidth: 0 }}>
										<VCenteredElement
											icon={
												<Avatar
													alt={f.recentPersonaName}
													src={avatarHashToURL(f.recentAvatarHash, "medium")}
												/>
											}
										/>
										<Stack sx={{ minWidth: 0 }}>
											<ForumRowLink
												variant={"body1"}
												label={f.recentForumTitle ?? ""}
												to={`/forums/thread/${f.recentForumThreadId}${Number(f.recentForumMessageId) > 0 ? `#${f.recentForumMessageId}` : ""}`}
											/>

											<Stack
												direction={"row"}
												spacing={1}
												sx={{ minWidth: 0, alignItems: "center" }}
											>
												<AccessTimeIcon
													sx={{ fontSize: 14, flexShrink: 0 }}
													color={"disabled"}
												/>
												<Typography variant={"body2"} noWrap sx={{ flexShrink: 0 }}>
													{renderTimestamp(f.recentCreatedOn)}
												</Typography>
												<Person2Icon sx={{ fontSize: 14, flexShrink: 0 }} color={"disabled"} />
												<Typography
													sx={{
														color: (theme) => theme.palette.text.secondary,
													}}
													component={RouterLink}
													to={`/profile/${f.recentSourceId}`}
													variant={"body2"}
													noWrap
												>
													{f.recentPersonaName}
												</Typography>
											</Stack>
										</Stack>
									</Stack>
								) : null}
							</Grid>
						</Grid>
					);
				})}
			</Stack>
		</ContainerWithHeaderAndButtons>
	);
};

function ForumOverview() {
	const { sendFlash } = useUserFlashCtx();
	const { hasPermission } = useAuth();
	const { data, isLoading } = useQuery(overview);

	const onNewCategory = useCallback(async () => {
		try {
			await NiceModal.show(ForumCategoryEditorModal, {});
			sendFlash("success", "Created new category successfully");
		} catch (e) {
			logErr(e);
		}
	}, [sendFlash]);

	const onNewForum = useCallback(async () => {
		try {
			await NiceModal.show(ForumForumEditorModal, {
				categories: data?.categories ?? [],
			});
			sendFlash("success", "Created new forum successfully");
		} catch (e) {
			logErr(e);
		}
	}, [data?.categories, sendFlash]);

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12, md: 9 }}>
				<Stack spacing={2}>
					{isLoading ? (
						<LoadingPlaceholder />
					) : (
						data?.categories
							.filter((c) => c.forums.length > 0)
							.map((cat) => {
								return <CategoryBlock category={cat} key={`category-${cat.forumCategoryId}`} />;
							})
					)}
				</Stack>
			</Grid>
			<Grid size={{ xs: 12, md: 3 }}>
				<Stack spacing={2}>
					<ForumRecentMessageActivity />
					<ForumRecentUserActivity />
					{hasPermission(Permission.FORUM_EDIT) && (
						<ContainerWithHeader
							title={"Mod Tools"}
							iconLeft={<ConstructionIcon />}
							padding={1.5}
							spacing={1.5}
						>
							<Typography variant={"body2"} color={"text.secondary"}>
								Create a category to group forums, or add a forum to an existing category.
							</Typography>
							<Stack spacing={1}>
								<Button
									onClick={onNewCategory}
									variant={"outlined"}
									color={"success"}
									size={"small"}
									fullWidth
									startIcon={<CategoryIcon />}
									sx={{ justifyContent: "flex-start" }}
								>
									New Category
								</Button>
								<Button
									onClick={onNewForum}
									variant={"outlined"}
									color={"success"}
									size={"small"}
									fullWidth
									startIcon={<ForumIcon />}
									sx={{ justifyContent: "flex-start" }}
								>
									New Forum
								</Button>
							</Stack>
						</ContainerWithHeader>
					)}
				</Stack>
			</Grid>
		</Grid>
	);
}
