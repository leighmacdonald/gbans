import { createConnectQueryKey, useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import NiceModal, { useModal } from "@ebay/nice-modal-react";
import type { MDXEditorMethods } from "@mdxeditor/editor";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import ConstructionIcon from "@mui/icons-material/Construction";
import LockIcon from "@mui/icons-material/Lock";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import ButtonGroup from "@mui/material/ButtonGroup";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import { useTheme } from "@mui/material/styles";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo, useRef } from "react";
import { z } from "zod/v4";
import { ContainerWithHeaderAndButtons } from "../component/ContainerWithHeaderAndButtons.tsx";
import { mdEditorRef } from "../component/form/field/MarkdownField.tsx";
import { ThreadMessageContainer } from "../component/forum/ForumThreadMessageContainer.tsx";
import { type ForumSearch, forumPagingSearch, forumSearchSchema } from "../component/forum/forumSearch.ts";
import { PaginatorLocal } from "../component/forum/PaginatorLocal.tsx";
import { buildQuoteBlock } from "../component/forum/quote.ts";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { ConfirmationModal } from "../component/modal/ConfirmationModal.tsx";
import { ForumThreadEditorModal } from "../component/modal/ForumThreadEditorModal.tsx";
import RouterLink from "../component/RouterLink.tsx";
import { VCenterBox } from "../component/VCenterBox.tsx";
import { useAppForm } from "../contexts/formContext.tsx";
import { useAuth } from "../hooks/useAuth.ts";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import { ForumService, type Message, type Thread } from "../rpc/forum/v1/forum_pb.ts";
import {
	thread,
	threadMessageDelete,
	threadMessages,
	threadReplyCreate,
} from "../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { logErr } from "../util/errors.ts";
import { useScrollOnPageChange, useScrollToLocation } from "../util/history.ts";
import { avatarHashToURL } from "../util/strings.ts";
import { clampPageIndex, paginateLocal, RowsPerPage } from "../util/table.ts";
import { renderTimestamp } from "../util/time.ts";

export const Route = createFileRoute("/_auth/forums/thread/$forumThreadId")({
	component: ForumThreadPage,
	validateSearch: (search) => forumSearchSchema.parse(search),
	head: ({ match }) => ({
		meta: match.context.meta({
			title: `Thread #${match.params.forumThreadId}`,
			description: "Forum thread discussion.",
			type: "article",
		}),
	}),
});

function ForumThreadPage() {
	const { isAuthenticated, hasPermission } = useAuth();
	const { forumThreadId } = Route.useParams();
	const { appInfo } = Route.useRouteContext();
	// The generated route tree does not carry search schema types (see forumSearch.ts),
	// so the validated search has to be asserted here.
	const { pageIndex = 0, pageSize = RowsPerPage.TwentyFive } = Route.useSearch() as ForumSearch;
	const transport = useTransport();
	const { sendFlash, sendError } = useUserFlashCtx();
	const queryClient = useQueryClient();
	const confirmModal = useModal(ConfirmationModal);
	const navigate = useNavigate();
	const routeNavigate = Route.useNavigate();
	const theme = useTheme();

	const { data: threadData, isLoading: isLoadingThread } = useQuery(thread, { forumThreadId: Number(forumThreadId) });

	const { data: messagesData, isLoading: isLoadingMessages } = useQuery(threadMessages, {
		forumThreadId: Number(forumThreadId),
	});

	// Paging lives in the URL so a page of a thread can be linked to and shared.
	const setPagination = useCallback(
		(next: { pageIndex: number; pageSize: number }) => {
			void routeNavigate({ search: () => forumPagingSearch(next.pageIndex, next.pageSize) });
		},
		[routeNavigate],
	);

	// The reply editor keeps its own handle: the per-message edit editors share
	// `mdEditorRef`, and a quote must never be inserted into one of those.
	const replyEditorRef = useRef<MDXEditorMethods | null>(null);
	const replyBoxRef = useRef<HTMLDivElement | null>(null);

	const canReply =
		isAuthenticated() && hasPermission(Permission.FORUM_WRITE) && !!threadData?.thread && !threadData.thread.locked;

	const onQuote = useCallback((message: Message) => {
		replyEditorRef.current?.insertMarkdown(buildQuoteBlock(message));
		// Focus without letting the browser scroll to the caret, so the container
		// below decides where the view lands.
		replyEditorRef.current?.focus(undefined, { preventScroll: true });
		// The inserted quote grows the editor, so the scroll has to wait for the
		// render that measures the taller page.
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				replyBoxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
			});
		});
	}, []);

	const onSave = async (_: Message) => {
		refreshMessages();
	};

	useScrollToLocation();

	const refreshMessages = () => {
		queryClient.invalidateQueries({
			queryKey: createConnectQueryKey({
				schema: ForumService.method.threadMessages,
				cardinality: "finite",
				transport,
				input: { forumThreadId: Number(forumThreadId) },
			}),
		});

		// The overview rows and thread list summarize the newest post, so a reply
		// has to refresh them too.
		queryClient.invalidateQueries({
			queryKey: createConnectQueryKey({
				schema: ForumService.method.overview,
				cardinality: "finite",
				transport,
				input: {},
			}),
		});

		const threadForumID = threadData?.thread?.forumId;
		if (threadForumID) {
			queryClient.invalidateQueries({
				queryKey: createConnectQueryKey({
					schema: ForumService.method.threads,
					cardinality: "finite",
					transport,
					input: { forumId: threadForumID },
				}),
			});
		}
	};

	const messageCount = (messagesData?.messages ?? []).length;
	const currentPage = clampPageIndex(pageIndex, messageCount, pageSize);
	useScrollOnPageChange(currentPage);
	const pageMessages = useMemo(() => {
		return paginateLocal(messagesData?.messages ?? [], currentPage, pageSize);
	}, [messagesData?.messages, currentPage, pageSize]);

	const firstPostID = useMemo(() => {
		if (Number(pageIndex) > 1 || !messagesData?.messages) {
			return -1;
		}
		if (messagesData.messages.length > 0) {
			return messagesData.messages[0].forumMessageId;
		}
		return -1;
	}, [messagesData, pageIndex]);

	const onEditThread = useCallback(async () => {
		try {
			const newThread = (await NiceModal.show(ForumThreadEditorModal, {
				thread: threadData?.thread,
			})) as Thread;

			if (newThread.forumThreadId === 0) {
				await navigate({ to: "/forums" });
			}
		} catch (e) {
			logErr(e);
		}
	}, [navigate, threadData?.thread]);

	const deleteMessageMutation = useMutation(threadMessageDelete, {
		onSuccess: async (_, variables) => {
			refreshMessages();
			sendFlash("success", `Messages deleted successfully: #${variables.forumMessageId}`);
			if (firstPostID === variables.forumMessageId) {
				await navigate({ to: "/forums" });
			}
		},
		onError: sendError,
	});

	const onMessageDeleted = useCallback(
		async (message: Message) => {
			const isFirstMessage = firstPostID === message.forumMessageId;
			const confirmed = await confirmModal.show({
				title: "Delete Post?",
				children: (
					<Box>
						{isFirstMessage && (
							<Typography variant={"body1"} sx={{ fontWeight: 700, color: theme.palette.error.dark }}>
								Please be aware that by deleting the first post in the thread, this will result in the
								deletion of the <i>entire thread</i>.
							</Typography>
						)}
						<Typography variant={"body1"}>This action cannot be undone.</Typography>
					</Box>
				),
			});

			if (!confirmed) {
				return;
			}

			deleteMessageMutation.mutate({ forumMessageId: message.forumMessageId });
		},
		[confirmModal, deleteMessageMutation, firstPostID, theme.palette.error.dark],
	);

	const createMessageMutation = useMutation(threadReplyCreate, {
		onSuccess: (message) => {
			refreshMessages();
			mdEditorRef.current?.setMarkdown("");
			form.reset();
			sendFlash("success", `New message created (#${message.message?.forumMessageId})`);
		},
		onError: sendError,
	});

	const form = useAppForm({
		onSubmit: async ({ value }) => {
			createMessageMutation.mutate({ bodyMd: value.bodyMd, forumThreadId: Number(forumThreadId) });
		},
		defaultValues: {
			bodyMd: "",
		},
		validators: {
			onBlur: z.object({ bodyMd: z.string().min(2, "Message must be at least 2 characters") }),
			onSubmit: z.object({ bodyMd: z.string().min(2, "Message must be at least 2 characters") }),
		},
	});

	const replyContainer = useMemo(() => {
		if (!isAuthenticated()) {
			return (
				<Navigate
					to={"/login"}
					search={{
						redirect: window.location.pathname + window.location.search,
					}}
				/>
			);
		} else if (!canReply) {
			// Posting is gated on FORUM_WRITE; hiding the editor avoids a submit that
			// the server would reject.
			return null;
		} else {
			return (
				<Paper ref={replyBoxRef} id={"reply-editor"}>
					<Box sx={{ padding: 2 }}>
						<form
							onSubmit={async (e) => {
								e.preventDefault();
								e.stopPropagation();
								await form.handleSubmit();
							}}
						>
							<Grid container sx={{ spacing: 2, justifyItems: "flex-end" }}>
								<Grid size={{ xs: 12 }}>
									<form.AppField
										name={"bodyMd"}
										children={(field) => {
											return (
												<field.MarkdownField
													label={"Message"}
													minHeight={400}
													editorRef={replyEditorRef}
												/>
											);
										}}
									/>
								</Grid>
								<Grid size={{ xs: 4 }}>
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
				</Paper>
			);
		}
	}, [isAuthenticated, canReply, form]);

	const buttons = useMemo(() => {
		if (hasPermission(Permission.FORUM_EDIT)) {
			return [
				<IconButton color={"warning"} onClick={onEditThread} key={"thread-buttons"}>
					<ConstructionIcon fontSize={"small"} />
				</IconButton>,
			];
		}
		return [];
	}, [hasPermission, onEditThread]);

	if (isLoadingThread || isLoadingThread || isLoadingMessages) {
		return <LoadingPlaceholder />;
	}
	return (
		<Stack spacing={2}>
			<ContainerWithHeaderAndButtons title={threadData?.thread?.title ?? ""} buttons={buttons} padding={2}>
				<Stack direction={"row"} spacing={1} sx={{ alignItems: "center" }}>
					<Avatar
						alt={threadData?.thread?.personaName ?? ""}
						src={avatarHashToURL(threadData?.thread?.avatarHash, "small")}
						sx={{ width: 24, height: 24 }}
					/>
					<VCenterBox>
						<Typography
							variant={"body2"}
							component={RouterLink}
							sx={{ color: (theme) => theme.palette.text.primary }}
							to={`/profile/${threadData?.thread?.sourceId}`}
						>
							{threadData?.thread?.personaName || String(threadData?.thread?.sourceId ?? "")}
						</Typography>
					</VCenterBox>
					<AccessTimeIcon sx={{ fontSize: 16 }} color={"disabled"} />
					<VCenterBox>
						<Typography variant={"body2"}>{renderTimestamp(threadData?.thread?.createdOn)}</Typography>
					</VCenterBox>
				</Stack>
				<Stack spacing={4}>
					{pageMessages.map((m) => {
						return (
							<ThreadMessageContainer
								assetURL={appInfo.assetUrl}
								onSave={onSave}
								message={m}
								key={`thread-message-id-${m.forumMessageId}`}
								onDelete={onMessageDeleted}
								onQuote={canReply ? onQuote : undefined}
								isFirstMessage={firstPostID === m.forumMessageId}
							/>
						);
					})}
				</Stack>
				<PaginatorLocal
					onRowsChange={(rows) => {
						setPagination({ pageIndex: 0, pageSize: rows });
					}}
					onPageChange={(page) => {
						setPagination({ pageIndex: page, pageSize });
					}}
					count={messageCount}
					rows={pageSize}
					page={currentPage}
				/>
			</ContainerWithHeaderAndButtons>
			{threadData?.thread?.locked && (
				<Paper>
					<Typography variant={"h4"} sx={{ textAlign: "center", padding: 1 }}>
						<LockIcon /> Thread Locked
					</Typography>
				</Paper>
			)}
			{replyContainer}
		</Stack>
	);
}
