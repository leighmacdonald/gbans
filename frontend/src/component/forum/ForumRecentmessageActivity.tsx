import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import { Person2 } from "@mui/icons-material";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import TodayIcon from "@mui/icons-material/Today";
import Avatar from "@mui/material/Avatar";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { recentMessages } from "../../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { avatarHashToURL } from "../../util/strings.ts";
import { renderTime, renderTimestamp } from "../../util/time.ts";
import { ContainerWithHeader } from "../ContainerWithHeader.tsx";
import { LoadingPlaceholder } from "../LoadingPlaceholder.tsx";
import RouterLink from "../RouterLink.tsx";
import { ForumRowLink } from "./ForumRowLink.tsx";

export const ForumRecentMessageActivity = () => {
	const { data, isLoading } = useQuery(recentMessages);

	const messages = data?.messages ?? [];

	return (
		<ContainerWithHeader title={"Latest Activity"} iconLeft={<TodayIcon />} padding={1.5}>
			{isLoading ? (
				<LoadingPlaceholder />
			) : messages.length === 0 ? (
				<Typography variant={"body2"} color={"text.secondary"}>
					No posts yet.
				</Typography>
			) : (
				<Stack divider={<Divider flexItem />} spacing={1.5}>
					{messages.map((m) => {
						return (
							<Stack key={`message-${m.forumMessageId}`} direction={"row"} spacing={1.5}>
								<Avatar
									alt={m.personaName}
									src={avatarHashToURL(m.avatarHash, "medium")}
									sx={{ width: 30, height: 30, alignSelf: "flex-start" }}
								/>
								{/* minWidth keeps long unbroken titles from pushing the row wider than the card. */}
								<Stack spacing={0.5} sx={{ minWidth: 0, flexGrow: 1 }}>
									<ForumRowLink
										variant={"body1"}
										label={m.title ?? ""}
										to={`/forums/thread/${m.forumThreadId}#${m.forumMessageId}`}
									/>
									<Stack direction={"row"} spacing={0.75} sx={{ alignItems: "center", minWidth: 0 }}>
										<AccessTimeIcon sx={{ fontSize: 14, flexShrink: 0 }} color={"disabled"} />
										<Tooltip title={renderTimestamp(m.createdOn)}>
											<Typography
												variant={"body2"}
												color={"text.secondary"}
												noWrap
												sx={{ flexShrink: 0 }}
											>
												{renderTime(m.createdOn ? timestampDate(m.createdOn) : new Date())}
											</Typography>
										</Tooltip>
										<Person2 sx={{ fontSize: 14, flexShrink: 0 }} color={"disabled"} />
										<Typography
											component={RouterLink}
											to={`/profile/${m.sourceId}`}
											variant={"body2"}
											noWrap
											sx={{
												color: (theme) => theme.palette.text.secondary,
												textDecoration: "none",
												"&:hover": {
													textDecoration: "underline",
												},
											}}
										>
											{m.personaName}
										</Typography>
									</Stack>
								</Stack>
							</Stack>
						);
					})}
				</Stack>
			)}
		</ContainerWithHeader>
	);
};
