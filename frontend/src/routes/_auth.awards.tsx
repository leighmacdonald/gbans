import { useQuery } from "@connectrpc/connect-query";
import Alert from "@mui/material/Alert";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import Grid from "@mui/system/Grid";
import { createFileRoute, redirect, stripSearchParams } from "@tanstack/react-router";
import { useMemo } from "react";
import z from "zod/v4";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { AwardPodiumCard } from "../component/stats/AwardPodiumCard.tsx";
import { LeaderboardBucketSelect } from "../component/stats/LeaderboardBucketSelect.tsx";
import { useLeadersBucket } from "../hooks/useLeadersBucket.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { AwardScope } from "../rpc/stats/v1/stats_pb.ts";
import { awardLeaderboard } from "../rpc/stats/v1/stats-StatsService_connectquery.ts";
import { ensureFeatureEnabled } from "../util/features.ts";
import { toTitleCase } from "../util/strings.ts";

const validateSearch = z.object({
	statsBucketId: z.number().optional(),
	scope: z.number().optional(),
});

export const Route = createFileRoute("/_auth/awards")({
	component: AwardsPage,
	validateSearch,
	search: { middlewares: [stripSearchParams({ statsBucketId: undefined, scope: undefined })] },
	beforeLoad: ({ context }) => {
		ensureFeatureEnabled(context.appInfo.statsEnabled && context.appInfo.awardsEnabled);
		if (!context.auth?.hasPermission(Permission.STATS_READ)) {
			throw redirect({ to: "/permission" });
		}
	},
	head: ({ match }) => ({
		meta: match.context.meta({
			title: "Player Awards",
			description: "The top three players for every award.",
		}),
	}),
});

const scopeOptions = [
	{ value: AwardScope.DAILY, label: "Daily" },
	{ value: AwardScope.WEEKLY, label: "Weekly" },
	{ value: AwardScope.MONTHLY, label: "Monthly" },
	{ value: AwardScope.YEARLY, label: "Yearly" },
	{ value: AwardScope.ALLTIME, label: "All time" },
] as const;

// Display order for the award categories, most played first.
const categoryOrder = ["combat", "support", "building", "objective", "weapon"];

function AwardsPage() {
	const { bucketID, setBucket, enabledBuckets, isLoadingBuckets } = useLeadersBucket();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();

	const scope = search.scope ?? AwardScope.ALLTIME;

	const { data, isLoading, isError, error } = useQuery(
		awardLeaderboard,
		{ statsBucketId: bucketID ?? 0, scope },
		{ enabled: bucketID != null },
	);

	const grouped = useMemo(() => {
		const groups = new Map<string, typeof awards>();

		const awards = data?.awards ?? [];

		for (const award of awards) {
			const list = groups.get(award.category) ?? [];
			list.push(award);
			groups.set(award.category, list);
		}

		const ordered = [...groups.entries()].sort(
			([a], [b]) => categoryRank(a) - categoryRank(b) || a.localeCompare(b),
		);

		for (const [, list] of ordered) {
			list.sort((a, b) => a.title.localeCompare(b.title));
		}

		return ordered;
	}, [data]);

	const periodStart = data?.periodStart;
	const periodLabel = useMemo(() => {
		// All-time awards cover every match played, so there is no date to show.
		if (!periodStart || scope === AwardScope.ALLTIME) {
			return null;
		}

		// Award windows are UTC days and weeks, so the label must be formatted in
		// UTC too; otherwise users west of UTC see the previous day.
		return new Date(Number(periodStart.seconds) * 1000).toLocaleDateString(undefined, {
			year: "numeric",
			month: "short",
			day: "numeric",
			timeZone: "UTC",
		});
	}, [periodStart, scope]);

	const handleScope = async (_event: unknown, value: AwardScope | null) => {
		if (value == null) {
			return;
		}

		await navigate({ to: "/awards", search: (prev) => ({ ...prev, scope: value }) });
	};

	return (
		<Stack spacing={2}>
			<Paper sx={{ padding: 1.5, overflow: "hidden" }}>
				<Stack spacing={1.5}>
					<Stack
						direction="row"
						spacing={1.5}
						useFlexGap
						alignItems="center"
						justifyContent="space-between"
						sx={{ flexWrap: "wrap" }}
					>
						<Stack direction="row" spacing={1} alignItems="baseline" useFlexGap sx={{ flexWrap: "wrap" }}>
							<Typography variant="h4" sx={{ fontWeight: 700 }}>
								Player Awards
							</Typography>
							<Typography variant="body2" color="textSecondary">
								{scopeLabel(scope)}
								{periodLabel ? ` · ${periodLabel}` : ""}
							</Typography>
						</Stack>
						<LeaderboardBucketSelect
							buckets={enabledBuckets}
							value={bucketID}
							onChange={setBucket}
							disabled={isLoadingBuckets}
						/>
					</Stack>
					<ToggleButtonGroup
						value={scope}
						exclusive
						size="small"
						onChange={handleScope}
						aria-label="Award period"
					>
						{scopeOptions.map((option) => (
							<ToggleButton key={option.value} value={option.value}>
								{option.label}
							</ToggleButton>
						))}
					</ToggleButtonGroup>
				</Stack>
			</Paper>

			{isLoading && <LoadingPlaceholder height={240} />}
			{isError && <Alert severity="error">{error?.message ?? "Failed to load awards"}</Alert>}
			{!isLoading && !isError && grouped.length === 0 && (
				<Alert severity="info">
					No awards have been resolved for this period yet. The award pass runs after the nightly stats
					refresh.
				</Alert>
			)}

			{!isLoading &&
				!isError &&
				grouped.map(([category, awards]) => (
					<Stack key={category} spacing={1.5}>
						<Typography variant="h6" sx={{ fontWeight: 700 }}>
							{toTitleCase(category)}
						</Typography>
						<Grid container spacing={2} alignItems="stretch">
							{awards.map((award) => (
								<Grid key={award.awardKey} size={{ xs: 12, sm: 6, md: 4 }}>
									<AwardPodiumCard
										title={award.title}
										verb={award.verb}
										variant={award.variant}
										winners={award.winners}
									/>
								</Grid>
							))}
						</Grid>
					</Stack>
				))}
		</Stack>
	);
}

function categoryRank(category: string): number {
	const index = categoryOrder.indexOf(category);

	return index === -1 ? categoryOrder.length : index;
}

function scopeLabel(scope: AwardScope): string {
	return scopeOptions.find((option) => option.value === scope)?.label ?? "All time";
}
