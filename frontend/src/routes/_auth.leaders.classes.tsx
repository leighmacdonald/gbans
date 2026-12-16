import { useQuery } from "@connectrpc/connect-query";
import Alert from "@mui/material/Alert";
import Stack from "@mui/material/Stack";
import Grid from "@mui/system/Grid";
import { createFileRoute, stripSearchParams } from "@tanstack/react-router";
import z from "zod/v4";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { LeaderboardCard } from "../component/stats/LeaderboardCard.tsx";
import { useLeadersBucket } from "../hooks/useLeadersBucket.ts";
import { Variant } from "../rpc/stats/v1/stats_pb.ts";
import { classLeaders } from "../rpc/stats/v1/stats-StatsService_connectquery.ts";
import { toTitleCase } from "../util/strings.ts";

const validateSearch = z.object({
	statsBucketId: z.number().optional(),
});

export const Route = createFileRoute("/_auth/leaders/classes")({
	component: ClassLeadersPage,
	validateSearch,
	search: { middlewares: [stripSearchParams({ statsBucketId: undefined })] },
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Class Leaders", description: "Top 5 players for each class." }),
	}),
});

function ClassLeadersPage() {
	const { bucketID } = useLeadersBucket();

	const { data, isLoading, isError, error } = useQuery(
		classLeaders,
		{ statsBucketId: bucketID ?? 0 },
		{ enabled: bucketID != null },
	);

	return (
		<Stack spacing={2}>
			{isLoading && <LoadingPlaceholder height={200} />}
			{isError && <Alert severity="error">{error?.message ?? "Failed to load leaders"}</Alert>}
			{!isLoading && !isError && (
				<Grid container spacing={2}>
					{(data?.classes ?? []).map((entry) => (
						<Grid key={entry.variant} size={{ xs: 12, sm: 6, md: 4 }}>
							<LeaderboardCard
								title={toTitleCase(entry.variant)}
								iconUrl={`/classes/${entry.variant}.png`}
								statsLink={{
									variant: Variant.CLASSES,
									variantKey: entry.variant,
									statsBucketId: bucketID,
								}}
								valueLabel={entry.variant === "medic" ? "Healing" : "Kills"}
								players={entry.players.flatMap((row) =>
									row.player
										? [
												{
													player: row.player,
													value: Number(entry.variant === "medic" ? row.healing : row.kills),
												},
											]
										: [],
								)}
							/>
						</Grid>
					))}
				</Grid>
			)}
		</Stack>
	);
}
