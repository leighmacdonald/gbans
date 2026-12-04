import { useQuery } from "@connectrpc/connect-query";
import Alert from "@mui/material/Alert";
import Stack from "@mui/material/Stack";
import Grid from "@mui/system/Grid";
import { createFileRoute, stripSearchParams } from "@tanstack/react-router";
import { useMemo } from "react";
import z from "zod/v4";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { LeaderboardCard } from "../component/stats/LeaderboardCard.tsx";
import { useLeadersBucket } from "../hooks/useLeadersBucket.ts";
import { overallLeaders } from "../rpc/stats/v1/stats-StatsService_connectquery.ts";

const validateSearch = z.object({
	statsBucketId: z.number().optional(),
});

export const Route = createFileRoute("/_auth/leaders/overall")({
	component: OverallLeadersPage,
	validateSearch,
	search: { middlewares: [stripSearchParams({ statsBucketId: undefined })] },
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Overall Leaders", description: "Top 10 all-time players." }),
	}),
});

function OverallLeadersPage() {
	const { bucketID } = useLeadersBucket();

	const { data, isLoading, isError, error } = useQuery(
		overallLeaders,
		{ statsBucketId: bucketID ?? 0 },
		{ enabled: bucketID != null },
	);

	const players = useMemo(
		() =>
			(data?.players ?? []).flatMap((row) =>
				row.player ? [{ player: row.player, kills: Number(row.kills), points: Number(row.points) }] : [],
			),
		[data],
	);

	return (
		<Stack spacing={2}>
			{isLoading && <LoadingPlaceholder height={200} />}
			{isError && <Alert severity="error">{error?.message ?? "Failed to load leaders"}</Alert>}
			{!isLoading && !isError && (
				<Grid container spacing={2}>
					<Grid size={{ xs: 12 }}>
						<LeaderboardCard title="Top 10 Overall" players={players} showPoints />
					</Grid>
				</Grid>
			)}
		</Stack>
	);
}
