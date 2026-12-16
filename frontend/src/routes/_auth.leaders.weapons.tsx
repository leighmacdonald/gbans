import { useQuery } from "@connectrpc/connect-query";
import Alert from "@mui/material/Alert";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import Grid from "@mui/system/Grid";
import { createFileRoute, stripSearchParams } from "@tanstack/react-router";
import { useMemo } from "react";
import z from "zod/v4";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { LeaderboardCard } from "../component/stats/LeaderboardCard.tsx";
import { useLeadersBucket } from "../hooks/useLeadersBucket.ts";
import { useLeadersFilterCtx } from "../hooks/useLeadersFilterCtx.ts";
import { Variant } from "../rpc/stats/v1/stats_pb.ts";
import { weaponLeaders } from "../rpc/stats/v1/stats-StatsService_connectquery.ts";
import { friendlyWeaponName } from "../util/weapons.ts";

const validateSearch = z.object({
	statsBucketId: z.number().optional(),
});

export const Route = createFileRoute("/_auth/leaders/weapons")({
	component: WeaponLeadersPage,
	validateSearch,
	search: { middlewares: [stripSearchParams({ statsBucketId: undefined })] },
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Weapon Leaders", description: "Top 3 players for each weapon." }),
	}),
});

function WeaponLeadersPage() {
	const { bucketID } = useLeadersBucket();
	const { filter } = useLeadersFilterCtx();

	const { data, isLoading, isError, error } = useQuery(
		weaponLeaders,
		{ statsBucketId: bucketID ?? 0 },
		{ enabled: bucketID != null },
	);

	const entries = useMemo(() => {
		const needle = filter.trim().toLowerCase();
		const all = data?.weapons ?? [];
		if (needle === "") {
			return all;
		}
		return all.filter(
			(entry) =>
				entry.variant.toLowerCase().includes(needle) ||
				friendlyWeaponName(entry.variant).toLowerCase().includes(needle),
		);
	}, [data, filter]);

	return (
		<Stack spacing={2}>
			{isLoading && <LoadingPlaceholder height={200} />}
			{isError && <Alert severity="error">{error?.message ?? "Failed to load leaders"}</Alert>}
			{!isLoading && !isError && entries.length === 0 && (
				<Typography variant="body2" color="textSecondary">
					No weapons found.
				</Typography>
			)}
			{!isLoading && !isError && (
				<Grid container spacing={2}>
					{entries.map((entry) => (
						<Grid key={entry.variant} size={{ xs: 12, sm: 6, md: 4 }}>
							<LeaderboardCard
								title={friendlyWeaponName(entry.variant)}
								iconUrl={`/weapons/${entry.variant}_light.png`}
								statsLink={{
									variant: Variant.WEAPONS,
									variantKey: entry.variant,
									statsBucketId: bucketID,
								}}
								players={entry.players.flatMap((row) =>
									row.player ? [{ player: row.player, value: Number(row.kills) }] : [],
								)}
							/>
						</Grid>
					))}
				</Grid>
			)}
		</Stack>
	);
}
