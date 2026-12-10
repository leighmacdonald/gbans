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
import type { SpeedrunPlacement } from "../../rpc/speedruns/v1/speedruns_pb.ts";
import { playerPlacements } from "../../rpc/speedruns/v1/speedruns-SpeedrunsService_connectquery.ts";
import { ContainerWithHeader } from "../ContainerWithHeader.tsx";
import { hasMedal, MedalIcon } from "../MedalIcon.tsx";
import { formatRunDuration, modeLabel } from "./SpeedrunEntry.tsx";

const placementLimit = 12;

const ordinalLabels = ["1st", "2nd", "3rd"] as const;

/**
 * The date a placement was set, formatted in UTC so it matches the rest of the
 * speedrun listings.
 */
function placedLabel(placement: SpeedrunPlacement): string | null {
	if (!placement.createdOn) {
		return null;
	}

	try {
		return timestampDate(placement.createdOn).toLocaleDateString(undefined, {
			year: "numeric",
			month: "short",
			day: "numeric",
			timeZone: "UTC",
		});
	} catch {
		return null;
	}
}

/** Lists the maps a player holds a top three time on, best placing first. */
export function PlayerSpeedrunsCard({ steamId }: { steamId: string }) {
	const { data, isLoading, isError } = useQuery(playerPlacements, {
		steamId: BigInt(steamId),
		limit: placementLimit,
	});

	// One group per placing, so the wins lead the card the same way they do for
	// awards.
	const groups = useMemo(() => {
		const byRank = new Map<number, SpeedrunPlacement[]>();

		for (const placement of data?.placements ?? []) {
			const group = byRank.get(placement.rank) ?? [];
			group.push(placement);
			byRank.set(placement.rank, group);
		}

		return [...byRank.entries()]
			.sort(([a], [b]) => a - b)
			.map(([rank, placements]) => ({
				rank,
				placements: placements.toSorted((a, b) => mapName(a).localeCompare(mapName(b))),
			}));
	}, [data]);

	if (isError) {
		return null;
	}

	const total = (data?.placements ?? []).length;

	return (
		<ContainerWithHeader
			title={`1000 Uncles Speedruns${total > 0 ? ` (${total})` : ""}`}
			iconLeft={<EmojiEventsIcon />}
			padding={2}
		>
			{isLoading ? (
				<Grid container spacing={1.5}>
					{Array.from({ length: 3 }).map((_, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: placeholder tiles
						<Grid key={i} size={{ xs: 6, sm: 4, md: 3 }}>
							<Skeleton variant={"rounded"} height={96} />
						</Grid>
					))}
				</Grid>
			) : total === 0 ? (
				<Typography variant={"body2"} color={"textSecondary"} sx={{ padding: 2 }}>
					No top three times yet.
				</Typography>
			) : (
				<Stack spacing={2}>
					{groups.map((group) => (
						<PlacementSection key={group.rank} rank={group.rank} placements={group.placements} />
					))}
				</Stack>
			)}
		</ContainerWithHeader>
	);
}

function PlacementSection({ rank, placements }: { rank: number; placements: SpeedrunPlacement[] }) {
	if (placements.length === 0) {
		return null;
	}

	return (
		<Box>
			<Typography variant="overline" sx={{ display: "block", color: "text.secondary", lineHeight: 1.6 }}>
				{ordinalLabels[rank - 1] ?? `#${rank}`} ({placements.length})
			</Typography>
			<Grid container spacing={1.5}>
				{placements.map((placement) => (
					<Grid key={`${placement.speedrunId}-${placement.category}`} size={{ xs: 6, sm: 4, md: 3 }}>
						<PlacementTile placement={placement} highlight={placement.rank === 1} />
					</Grid>
				))}
			</Grid>
		</Box>
	);
}

function mapName(placement: SpeedrunPlacement): string {
	return placement.map?.name ?? "unknown";
}

function PlacementTile({ placement, highlight }: { placement: SpeedrunPlacement; highlight: boolean }) {
	const name = mapName(placement);
	const placed = placedLabel(placement);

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
			    would override the auto margin that pushes the time to the right. */}
			<Stack direction="row" alignItems="center" sx={{ gap: 0.75, marginBottom: 0.25 }}>
				<PlacementTrophy rank={placement.rank} />
				<Typography
					variant="caption"
					sx={{ fontWeight: 700, color: highlight ? "warning.main" : "text.secondary", lineHeight: 1 }}
				>
					{ordinalLabels[placement.rank - 1] ?? `#${placement.rank}`}
				</Typography>
				<Tooltip title={"Run time"}>
					<Typography
						component="span"
						variant="caption"
						sx={{ marginLeft: "auto", fontWeight: 700, fontVariantNumeric: "tabular-nums", lineHeight: 1 }}
					>
						{formatRunDuration(placement.duration)}
					</Typography>
				</Tooltip>
			</Stack>
			<Tooltip title={name}>
				<Typography
					component="a"
					href={`/speedruns/${encodeURIComponent(name)}`}
					variant="subtitle2"
					noWrap
					sx={{
						fontWeight: 700,
						color: "inherit",
						textDecoration: "none",
						"&:hover": { textDecoration: "underline" },
					}}
				>
					{name}
				</Typography>
			</Tooltip>
			<Typography variant="caption" sx={{ fontWeight: 700 }} noWrap>
				{modeLabel(placement.category)}
			</Typography>
			{placed && (
				<Typography variant="caption" color="textSecondary" noWrap>
					{placed}
				</Typography>
			)}
			<Typography variant="body2" sx={{ marginTop: "auto" }} noWrap color="textSecondary">
				{placement.playerCount}{" "}
				<Typography component="span" variant="caption" color="textSecondary">
					players
				</Typography>
			</Typography>
		</Paper>
	);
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

function PlacementTrophy({ rank }: { rank: number }) {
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
