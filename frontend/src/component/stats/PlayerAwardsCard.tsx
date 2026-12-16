import { timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import Grid from "@mui/system/Grid";
import { useMemo } from "react";
import type { PlayerAward } from "../../rpc/stats/v1/stats_pb.ts";
import { AwardScope } from "../../rpc/stats/v1/stats_pb.ts";
import { playerAwards } from "../../rpc/stats/v1/stats-StatsService_connectquery.ts";
import { humanCount, toTitleCase } from "../../util/strings.ts";
import { friendlyWeaponName } from "../../util/weapons.ts";
import { ContainerWithHeader } from "../ContainerWithHeader.tsx";
import { hasMedal, MedalIcon } from "../MedalIcon.tsx";

const awardPreviewLimit = 24;

const scopeLabels: Record<AwardScope, string> = {
	[AwardScope.UNSPECIFIED]: "Award",
	[AwardScope.DAILY]: "Daily",
	[AwardScope.WEEKLY]: "Weekly",
	[AwardScope.MONTHLY]: "Monthly",
	[AwardScope.YEARLY]: "Yearly",
	[AwardScope.ALLTIME]: "All time",
};

const ordinalLabels = ["1st", "2nd", "3rd"] as const;

/** The group an award belongs to: daily, weekly, monthly, yearly or all-time. */
function scopeLabel(award: PlayerAward): string {
	return scopeLabels[award.scope] ?? "Award";
}

/**
 * The most recent time the award was won, formatted in UTC to match the award
 * windows. All-time awards span every match ever played, so they carry no date.
 */
function lastWonLabel(award: PlayerAward): string | null {
	if (award.scope === AwardScope.ALLTIME || !award.periodStart) {
		return null;
	}
	try {
		const when = timestampDate(award.periodStart);
		const formatted = when.toLocaleDateString(undefined, {
			year: "numeric",
			month: "short",
			day: "numeric",
			timeZone: "UTC",
		});
		return `Last won ${formatted}`;
	} catch {
		return null;
	}
}

/** How many times the award was won, for example "9 wins". */
function winsLabel(wins: number): string {
	return wins <= 1 ? "1 win" : `${wins} wins`;
}

/** Lists the awards a player has won, first places before other placings. */
export function PlayerAwardsCard({ steamId }: { steamId: string }) {
	const { data, isLoading, isError } = useQuery(playerAwards, { steamId, limit: awardPreviewLimit });

	// Awards are resolved per stats group, so group by it first: the same award
	// won in two groups is two entries, not one merged win count. Inside a group
	// the award windows are ordered widest first, with the best placings ahead of
	// the rest.
	const bucketGroups = useMemo(() => {
		const byBucket = new Map<number, { bucketName: string; awards: PlayerAward[] }>();

		for (const award of data?.awards ?? []) {
			const group = byBucket.get(award.statsBucketId) ?? { bucketName: award.bucketName, awards: [] };
			group.awards.push(award);
			byBucket.set(award.statsBucketId, group);
		}

		return [...byBucket.entries()]
			.sort(([a], [b]) => a - b)
			.map(([statsBucketId, { bucketName, awards }]) => {
				const byScope = new Map<AwardScope, PlayerAward[]>();

				for (const award of awards) {
					const group = byScope.get(award.scope) ?? [];
					group.push(award);
					byScope.set(award.scope, group);
				}

				const scopes = [...byScope.entries()]
					.sort(([a], [b]) => scopeRank(a) - scopeRank(b))
					.map(([scope, scopeAwards]) => ({
						scope,
						awards: scopeAwards.toSorted(
							(a, b) => a.rank - b.rank || awardTitle(a).localeCompare(awardTitle(b)),
						),
						// Every period the awards were won in counts, not just the
						// distinct awards, so a daily streak adds up.
						wins: scopeAwards.reduce((sum, award) => sum + award.wins, 0),
					}));

				return {
					statsBucketId,
					bucketName,
					scopes,
					wins: scopes.reduce((sum, scope) => sum + scope.wins, 0),
				};
			});
	}, [data]);

	if (isError) {
		return null;
	}

	if (isLoading) {
		return (
			<ContainerWithHeader title={"Awards"} iconLeft={<EmojiEventsIcon />} padding={2}>
				<Grid container spacing={1.5}>
					{Array.from({ length: 4 }).map((_, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: placeholder tiles
						<Grid key={i} size={{ xs: 6, sm: 4, md: 3 }}>
							<Skeleton variant={"rounded"} height={96} />
						</Grid>
					))}
				</Grid>
			</ContainerWithHeader>
		);
	}

	if (bucketGroups.length === 0) {
		return (
			<ContainerWithHeader title={"Awards"} iconLeft={<EmojiEventsIcon />} padding={2}>
				<Typography variant={"body2"} color={"textSecondary"} sx={{ padding: 2 }}>
					No awards won yet.
				</Typography>
			</ContainerWithHeader>
		);
	}

	// Every stats group gets its own container: its awards are resolved
	// independently, so their win counts never belong in the same total.
	return (
		<Stack spacing={2}>
			{bucketGroups.map((group) => (
				<ContainerWithHeader
					key={group.statsBucketId}
					title={`${toTitleCase(group.bucketName) || "Stats group"} Awards (${group.wins})`}
					iconLeft={<EmojiEventsIcon />}
					padding={2}
				>
					<Stack spacing={1.5}>
						{group.scopes.map((scope) => (
							<AwardSection
								key={`${group.statsBucketId}-${scope.scope}`}
								scope={scope.scope}
								awards={scope.awards}
								wins={scope.wins}
							/>
						))}
					</Stack>
				</ContainerWithHeader>
			))}
		</Stack>
	);
}

/** Orders the award windows widest first so all-time leads the card. */
function scopeRank(scope: AwardScope): number {
	switch (scope) {
		case AwardScope.ALLTIME:
			return 0;
		case AwardScope.YEARLY:
			return 1;
		case AwardScope.MONTHLY:
			return 2;
		case AwardScope.WEEKLY:
			return 3;
		case AwardScope.DAILY:
			return 4;
		default:
			return 5;
	}
}

function AwardSection({ scope, awards, wins }: { scope: AwardScope; awards: PlayerAward[]; wins: number }) {
	if (awards.length === 0) {
		return null;
	}

	return (
		<Box>
			<Typography variant="overline" sx={{ display: "block", color: "text.secondary", lineHeight: 1.6 }}>
				{scopeLabels[scope] ?? "Award"} ({wins})
			</Typography>
			<Grid container spacing={1.5}>
				{awards.map((award) => (
					<Grid
						key={`${award.awardKey}-${award.scope}-${award.periodStart?.seconds ?? 0}`}
						size={{ xs: 6, sm: 4, md: 3 }}
					>
						<AwardTile award={award} highlight={award.rank === 1} />
					</Grid>
				))}
			</Grid>
		</Box>
	);
}

/** Weapon awards are titled from their weapon code, so use the friendly name. */
function awardTitle(award: PlayerAward): string {
	return award.variant ? `Top ${friendlyWeaponName(award.variant)}` : award.title;
}

function AwardTile({ award, highlight }: { award: PlayerAward; highlight: boolean }) {
	return (
		<Paper
			variant="outlined"
			sx={{
				height: "100%",
				padding: 1.25,
				display: "flex",
				flexDirection: "column",
				gap: 0.25,
				borderColor: highlight ? "warning.main" : "divider",
				background: highlight
					? (theme) =>
							`linear-gradient(135deg, ${theme.palette.warning.main}22 0%, ${theme.palette.warning.main}05 100%)`
					: undefined,
			}}
		>
			{/* gap rather than spacing: Stack spacing sets a child margin-left, which
			    would override the auto margin that pushes the count to the right. */}
			<Stack direction="row" alignItems="center" sx={{ gap: 0.75, marginBottom: 0.25 }}>
				<AwardTrophy rank={award.rank} />
				<Typography
					variant="caption"
					sx={{ fontWeight: 700, color: highlight ? "warning.main" : "text.secondary", lineHeight: 1 }}
				>
					{ordinalLabels[award.rank - 1] ?? `#${award.rank}`}
				</Typography>
				<Tooltip title={`Won in ${award.wins} ${periodNoun(award)}`}>
					<Box
						component="span"
						sx={{
							marginLeft: "auto",
							paddingX: 0.6,
							borderRadius: 1,
							fontSize: "0.7rem",
							fontWeight: 700,
							lineHeight: 1.6,
							// The winning badge needs text that contrasts with its own
							// background, not the tile behind it.
							color: highlight ? "warning.contrastText" : "text.secondary",
							bgcolor: highlight ? "warning.main" : "action.selected",
						}}
					>
						{winsLabel(award.wins)}
					</Box>
				</Tooltip>
			</Stack>
			<Tooltip title={awardTitle(award)}>
				<Typography
					variant="subtitle2"
					sx={{
						fontWeight: 700,
						overflow: "hidden",
						display: "-webkit-box",
						WebkitLineClamp: 2,
						WebkitBoxOrient: "vertical",
					}}
				>
					{awardTitle(award)}
				</Typography>
			</Tooltip>
			<Typography variant="caption" sx={{ fontWeight: 700 }} noWrap>
				{scopeLabel(award)}
			</Typography>
			{lastWonLabel(award) && (
				<Typography variant="caption" color="textSecondary" noWrap>
					{lastWonLabel(award)}
				</Typography>
			)}
			<Typography variant="body2" title={award.verb} sx={{ marginTop: "auto", fontWeight: 700 }} noWrap>
				{humanCount(Number(award.count))}{" "}
				<Typography component="span" variant="caption" color="textSecondary">
					{award.verb}
				</Typography>
			</Typography>
		</Paper>
	);
}

/** Names the window a repeated win count refers to. */
function periodNoun(award: PlayerAward): string {
	switch (award.scope) {
		case AwardScope.DAILY:
			return "days";
		case AwardScope.WEEKLY:
			return "weeks";
		case AwardScope.MONTHLY:
			return "months";
		case AwardScope.YEARLY:
			return "years";
		default:
			return "periods";
	}
}

/**
 * Dark outline drawn around the trophy glyph so the medal colours stay defined
 * against the light gold tile. Four drop shadows, one per direction, are the
 * usual way to outline a font icon.
 */
const trophyOutline = {
	display: "flex",
	alignItems: "center",
	filter:
		"drop-shadow(1px 0 0 rgba(0,0,0,0.8)) drop-shadow(-1px 0 0 rgba(0,0,0,0.8)) " +
		"drop-shadow(0 1px 0 rgba(0,0,0,0.8)) drop-shadow(0 -1px 0 rgba(0,0,0,0.8))",
};

/** Gold, silver and bronze trophies for the podium, a plain trophy otherwise. */
function AwardTrophy({ rank }: { rank: number }) {
	const index = rank - 1;

	return (
		<Box sx={trophyOutline}>
			{hasMedal(index) ? (
				<MedalIcon index={index} size={20} />
			) : (
				<EmojiEventsIcon sx={{ fontSize: 20, color: "text.disabled" }} />
			)}
		</Box>
	);
}
