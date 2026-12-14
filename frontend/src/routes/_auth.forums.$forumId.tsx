import { createConnectQueryKey, useQuery, useTransport } from "@connectrpc/connect-query";
import NiceModal, { useModal } from "@ebay/nice-modal-react";
import BuildIcon from "@mui/icons-material/Build";
import LockIcon from "@mui/icons-material/Lock";
import MessageIcon from "@mui/icons-material/Message";
import PostAddIcon from "@mui/icons-material/PostAdd";
import PushPinIcon from "@mui/icons-material/PushPin";
import Avatar from "@mui/material/Avatar";
import Button from "@mui/material/Button";
import ButtonGroup from "@mui/material/ButtonGroup";
import Grid from "@mui/material/Grid";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { ContainerWithHeaderAndButtons } from "../component/ContainerWithHeaderAndButtons.tsx";
import { ErrorDetails } from "../component/ErrorDetails.tsx";
import { ForumRowLink } from "../component/forum/ForumRowLink.tsx";
import { type ForumSearch, forumPagingSearch, forumSearchSchema } from "../component/forum/forumSearch.ts";
import { PaginatorLocal } from "../component/forum/PaginatorLocal.tsx";
import { VCenteredElement } from "../component/Heading.tsx";
import { ForumForumEditorModal } from "../component/modal/ForumForumEditorModal.tsx";
import { ForumThreadCreatorModal } from "../component/modal/ForumThreadCreatorModal.tsx";
import RouterLink from "../component/RouterLink.tsx";
import { VCenterBox } from "../component/VCenterBox.tsx";
import { AppError } from "../error.tsx";
import { useAuth } from "../hooks/useAuth.ts";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import { type Forum, ForumService, type Thread, type ThreadWithSource } from "../rpc/forum/v1/forum_pb.ts";
import { forum, overview, threads } from "../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { logErr } from "../util/errors.ts";
import { useScrollOnPageChange } from "../util/history.ts";
import { avatarHashToURL } from "../util/strings.ts";
import { clampPageIndex, paginateLocal, RowsPerPage } from "../util/table.ts";
import { renderTimestamp } from "../util/time.ts";

export const Route = createFileRoute("/_auth/forums/$forumId")({
	component: ForumPage,
	// loader: async ({ context, abortController, params }) => {
	// 	const { forum_id } = params;
	// 	const forumQueryOpts = {
	// 		queryKey: forumQueryKey(forum_id),
	// 		queryFn: async () => {
	// 			return await apiForum(Number(forum_id), abortController.signal);
	// 		},
	// 	};
	// 	const forum = await context.queryClient.fetchQuery(forumQueryOpts);
	// 	const threadsQueryOpts: FetchQueryOptions<ForumThread[]> = {
	// 		queryKey: forumThreadsQueryKey(forum_id),
	// 		queryFn: async () => {
	// 			return (await apiGetThreads({ forum_id: Number(forum_id) }, abortController.signal)) ?? [];
	// 		},
	// 	};
	//
	// 	const threads = await context.queryClient.fetchQuery(threadsQueryOpts);
	// 	return { forum, threads };
	// },
	validateSearch: (search) => forumSearchSchema.parse(search),
	head: ({ match }) => ({
		meta: match.context.meta({ title: `Forum #${match.params.forumId}`, description: "Forum discussions." }),
	}),
	errorComponent: ({ error }) => {
		if (error instanceof AppError) {
			return <ErrorDetails error={error} />;
		}
		return <div>Oops</div>;
	},
});

function ForumPage() {
	const queryClient = useQueryClient();
	const transport = useTransport();
	const { forumId } = Route.useParams();
	const { data: forumData, isLoading: isLoadingForum } = useQuery(forum, { forumId: Number(forumId) });
	const { data: threadsData, isLoading: isLoadingThreads } = useQuery(threads, { forumId: Number(forumId) });
	// Only needed to populate the category list of the forum editor.
	const { data: overviewData } = useQuery(overview);
	const modalCreate = useModal(ForumThreadCreatorModal);
	const { isAuthenticated, hasPermission } = useAuth();
	const { sendFlash } = useUserFlashCtx();
	const navigate = useNavigate();
	const routeNavigate = Route.useNavigate();

	// Paging lives in the URL so a page of the thread list can be linked to and shared.
	// The generated route tree does not carry search schema types, so the validated
	// search has to be asserted here.
	const { pageIndex: searchPageIndex = 0, pageSize = RowsPerPage.TwentyFive } = Route.useSearch() as ForumSearch;
	const setPagination = useCallback(
		(next: { pageIndex: number; pageSize: number }) => {
			void routeNavigate({ search: () => forumPagingSearch(next.pageIndex, next.pageSize) });
		},
		[routeNavigate],
	);

	const threadCount = threadsData?.threads.length ?? 0;
	// The page index is kept in range so removing threads or shrinking the page
	// size never leaves the list showing an empty page.
	const pageIndex = clampPageIndex(searchPageIndex, threadCount, pageSize);
	useScrollOnPageChange(pageIndex);
	const pageThreads = useMemo(() => {
		return paginateLocal(threadsData?.threads ?? [], pageIndex, pageSize);
	}, [threadsData?.threads, pageIndex, pageSize]);

	const onNewThread = useCallback(async () => {
		try {
			// Cancelling resolves undefined, so there is nothing to open.
			const thread = (await modalCreate.show({ forum: forumData?.forum })) as Thread | undefined;
			if (!thread) {
				return;
			}
			// The overview rows show the newest post, which is this thread's opening post.
			await queryClient.invalidateQueries({
				queryKey: createConnectQueryKey({
					schema: ForumService.method.overview,
					cardinality: "finite",
					transport,
					input: {},
				}),
			});
			await navigate({ to: `/forums/thread/${thread.forumThreadId}` });
			await modalCreate.hide();
		} catch (e) {
			sendFlash("error", `${e}`);
		}
	}, [modalCreate, navigate, queryClient, sendFlash, forumData?.forum, transport]);

	const onEditForum = useCallback(async () => {
		try {
			const edited = (await NiceModal.show(ForumForumEditorModal, {
				forum: forumData?.forum,
				categories: overviewData?.categories ?? [],
			})) as Forum | undefined;
			if (!edited) {
				return;
			}

			await queryClient.invalidateQueries({
				queryKey: createConnectQueryKey({
					schema: ForumService.method.forum,
					cardinality: "finite",
					transport,
					input: { forumId: Number(forumId) },
				}),
			});
			await queryClient.invalidateQueries({
				queryKey: createConnectQueryKey({
					schema: ForumService.method.overview,
					cardinality: "finite",
					transport,
					input: {},
				}),
			});
			sendFlash("success", "Updated forum successfully");
		} catch (e) {
			logErr(e);
		}
	}, [forumData?.forum, overviewData?.categories, queryClient, transport, forumId, sendFlash]);

	const headerButtons = useMemo(() => {
		const buttons = [];

		if (hasPermission(Permission.FORUM_EDIT)) {
			buttons.push(
				<Button
					startIcon={<BuildIcon />}
					color={"warning"}
					variant={"contained"}
					size={"small"}
					key={"btn-edit-forum"}
					onClick={onEditForum}
				>
					Edit
				</Button>,
			);
		}
		buttons.push(
			<Button
				disabled={!isAuthenticated() || !hasPermission(Permission.FORUM_WRITE)}
				variant={"contained"}
				color={"success"}
				size={"small"}
				onClick={onNewThread}
				startIcon={<PostAddIcon />}
				key={"btn-new-post"}
			>
				New Thread
			</Button>,
		);
		return [<ButtonGroup key={"forum-header-buttons"}>{buttons}</ButtonGroup>];
	}, [hasPermission, isAuthenticated, onEditForum, onNewThread]);

	if (isLoadingForum || isLoadingThreads || !forumData?.forum) {
		return;
	}

	return (
		<ContainerWithHeaderAndButtons title={forumData.forum.title} iconLeft={<MessageIcon />} buttons={headerButtons}>
			<Stack spacing={2}>
				{pageThreads.map((t) => {
					return <ForumThreadRow thread={t} key={`ft-${t.thread?.forumThreadId}`} />;
				})}
				<PaginatorLocal
					onRowsChange={(rows) => {
						setPagination({ pageIndex: 0, pageSize: rows });
					}}
					onPageChange={(page) => {
						setPagination({ pageIndex: page, pageSize });
					}}
					count={threadsData?.threads.length ?? 0}
					rows={pageSize}
					page={pageIndex}
				/>
			</Stack>
		</ContainerWithHeaderAndButtons>
	);
}

const ForumThreadRow = ({ thread }: { thread: ThreadWithSource }) => {
	return (
		<Grid
			container
			spacing={1}
			sx={{
				"&:hover": {
					backgroundColor: (theme) => theme.palette.background.default,
				},
			}}
		>
			<Grid size={{ xs: 12, md: 8 }}>
				<Stack direction={"row"} spacing={2}>
					<VCenteredElement
						icon={<Avatar alt={thread.personaName} src={avatarHashToURL(thread.avatarHash, "medium")} />}
					/>
					<Stack>
						<Stack
							direction={"row"}
							sx={{
								justifyContent: "space-between",
							}}
						>
							<ForumRowLink
								label={String(thread.thread?.title)}
								to={`/forums/thread/${thread.thread?.forumThreadId}`}
							/>
						</Stack>
						<Stack direction={"row"} spacing={1}>
							{thread.thread?.sticky && (
								<VCenterBox>
									<PushPinIcon fontSize={"small"} />
								</VCenterBox>
							)}
							{thread.thread?.locked && (
								<VCenterBox>
									<LockIcon fontSize={"small"} />
								</VCenterBox>
							)}
							<Typography
								variant={"body2"}
								component={RouterLink}
								to={`/profile/${thread.thread?.sourceId}`}
								sx={{
									color: (theme) => theme.palette.text.secondary,
									textDecoration: "none",
									"&:hover": { textDecoration: "underline" },
								}}
							>
								{thread.personaName}
							</Typography>
						</Stack>
					</Stack>
				</Stack>
			</Grid>
			<Grid size={{ xs: 6, md: 1 }}>
				<Grid
					container
					sx={{
						justifyContent: "space-between",
					}}
				>
					<Grid size={{ xs: 6 }}>
						<Typography variant={"body1"} align={"left"}>
							Replies:
						</Typography>
					</Grid>
					<Grid
						size={{ xs: 6 }}
						sx={{
							alignContent: "flex-end",
						}}
					>
						<Typography variant={"body1"} align={"right"}>
							{thread.thread?.replies}
						</Typography>
					</Grid>
					<Grid size={{ xs: 6 }}>
						<Typography variant={"body2"}>Views:</Typography>
					</Grid>
					<Grid
						size={{ xs: 6 }}
						sx={{
							alignContent: "flex-end",
						}}
					>
						<Typography variant={"body2"} align={"right"}>
							{thread.thread?.views}
						</Typography>
					</Grid>
				</Grid>
			</Grid>
			<Grid size={{ xs: 6, md: 3 }}>
				{thread.recentForumMessageId && Number(thread.recentForumMessageId) > 0 ? (
					<Stack
						direction={"row"}
						spacing={1}
						sx={{
							justifyContent: "end",
						}}
					>
						<Stack>
							<Typography
								variant={"body2"}
								align={"right"}
								component={RouterLink}
								to={`/forums/thread/${thread.thread?.forumThreadId}#${thread.recentForumMessageId}`}
								sx={{
									fontWeight: 700,
									color: (theme) => theme.palette.text.primary,
									textDecoration: "none",
								}}
							>
								{renderTimestamp(thread.recentCreatedOn)}
							</Typography>
							<Typography
								align={"right"}
								variant={"body2"}
								sx={{
									color: (theme) => theme.palette.text.secondary,
									textDecoration: "none",
								}}
								component={RouterLink}
								to={`/profile/${thread.recentSteamId}`}
							>
								{thread.recentPersonaName}
							</Typography>
						</Stack>
						<VCenterBox>
							<Avatar
								sx={{ height: "32px", width: "32px" }}
								alt={avatarHashToURL(thread.recentAvatarHash, "small")}
							/>
						</VCenterBox>
					</Stack>
				) : null}
			</Grid>
		</Grid>
	);
};
