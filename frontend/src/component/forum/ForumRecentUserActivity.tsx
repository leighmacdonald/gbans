import { useQuery } from "@connectrpc/connect-query";
import PeopleIcon from "@mui/icons-material/People";
import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { activeUsers } from "../../rpc/forum/v1/forum-ForumService_connectquery.ts";
import { ContainerWithHeader } from "../ContainerWithHeader.tsx";
import { LoadingPlaceholder } from "../LoadingPlaceholder.tsx";
import RouterLink from "../RouterLink.tsx";

export const ForumRecentUserActivity = () => {
	const { data, isLoading } = useQuery(activeUsers);

	const users = data?.userActivity ?? [];

	return (
		<ContainerWithHeader title={`Users Online ${users.length}`} iconLeft={<PeopleIcon />} padding={1.5}>
			{isLoading ? (
				<LoadingPlaceholder />
			) : users.length === 0 ? (
				<Typography variant={"body2"} color={"text.secondary"}>
					Nobody is online right now.
				</Typography>
			) : (
				<Stack direction={"row"} spacing={1} sx={{ flexWrap: "wrap", rowGap: 0.5 }}>
					{users.map((a) => {
						return (
							<Chip
								key={`activity-${a.steamId}`}
								component={RouterLink}
								to={`/profile/${a.steamId}`}
								label={a.personaName}
								clickable
								size={"small"}
								variant={"outlined"}
							/>
						);
					})}
				</Stack>
			)}
		</ContainerWithHeader>
	);
};
