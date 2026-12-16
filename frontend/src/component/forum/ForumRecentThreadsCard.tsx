import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import ForumIcon from "@mui/icons-material/Forum";
import Box from "@mui/material/Box";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useMemo } from "react";
import { userRecentThreads } from "../../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { renderTimeDistance } from "../../util/time.ts";
import { ContainerWithHeader } from "../ContainerWithHeader.tsx";
import { LoadingPlaceholder } from "../LoadingPlaceholder.tsx";
import RouterLink from "../RouterLink.tsx";

/**
 * The threads a player was most recently active in. The server already drops
 * threads the viewer cannot read and returns at most one entry per thread.
 */
export const ForumRecentThreadsCard = ({ steamId }: { steamId: string }) => {
	const request = useMemo(() => ({ steamId }), [steamId]);
	const { data, isLoading } = useQuery(userRecentThreads, request, {
		enabled: Number(steamId) > 0,
	});

	const threads = data?.threads ?? [];

	return (
		<ContainerWithHeader title={"Recent Forum Activity"} iconLeft={<ForumIcon />} padding={1.5}>
			{isLoading ? (
				<LoadingPlaceholder />
			) : threads.length === 0 ? (
				<Typography variant={"body2"} color={"text.secondary"}>
					No forum posts yet.
				</Typography>
			) : (
				<Stack divider={<Divider flexItem />} spacing={1.5}>
					{threads.map((thread) => {
						return (
							<Box key={`recent-thread-${thread.forumThreadId}`}>
								<Stack direction={"row"} spacing={1} sx={{ alignItems: "baseline" }}>
									<Typography
										variant={"body2"}
										component={RouterLink}
										to={`/forums/thread/${thread.forumThreadId}#${thread.forumMessageId}`}
										sx={{
											fontWeight: 700,
											minWidth: 0,
											overflow: "hidden",
											textOverflow: "ellipsis",
											whiteSpace: "nowrap",
											color: (theme) => theme.palette.text.primary,
											textDecoration: "none",
											"&:hover": { textDecoration: "underline" },
										}}
									>
										{thread.threadTitle}
									</Typography>
									<Typography variant={"caption"} color={"text.secondary"} sx={{ flexShrink: 0 }}>
										{thread.lastActivity
											? renderTimeDistance(timestampDate(thread.lastActivity))
											: ""}
									</Typography>
								</Stack>
								<Typography variant={"caption"} color={"text.secondary"} component={"div"}>
									{thread.forumTitle}
								</Typography>
								{thread.excerpt !== "" && (
									<Typography
										variant={"body2"}
										color={"text.secondary"}
										sx={{
											minWidth: 0,
											overflow: "hidden",
											display: "-webkit-box",
											WebkitLineClamp: 2,
											WebkitBoxOrient: "vertical",
										}}
									>
										{thread.excerpt}
									</Typography>
								)}
							</Box>
						);
					})}
				</Stack>
			)}
		</ContainerWithHeader>
	);
};
