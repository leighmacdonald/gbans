import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { PersonDisplay } from "../../rpc/person/v1/person_core_pb.ts";
import { TimeBucket, type Variant } from "../../rpc/stats/v1/stats_pb.ts";
import { CompactNumber } from "../CompactNumber.tsx";
import { PersonCell } from "../PersonCell.tsx";
import { TextLink } from "../TextLink.tsx";

export type LeaderboardPlayer = {
	player: PersonDisplay;
	kills: number;
	points?: number;
};

export type LeaderboardStatsLink = {
	variant: Variant;
	variantKey: string;
	statsBucketId?: number;
};

type LeaderboardCardProps = {
	title: string;
	iconUrl?: string | null;
	players: LeaderboardPlayer[];
	showPoints?: boolean;
	statsLink?: LeaderboardStatsLink;
};

// Gold, silver and bronze for the three podium positions.
const medalColours = ["#FFD700", "#C0C0C0", "#CD7F32"] as const;

export function LeaderboardCard({ title, iconUrl, players, showPoints = false, statsLink }: LeaderboardCardProps) {
	const [iconFailed, setIconFailed] = useState(false);

	return (
		<Paper sx={{ padding: 2, height: "100%", overflow: "hidden" }}>
			<Stack direction="row" spacing={1} alignItems="center" sx={{ marginBottom: 1.5 }}>
				{iconUrl && !iconFailed && <BoxImage src={iconUrl} onError={() => setIconFailed(true)} />}
				{statsLink ? (
					<TextLink
						to="/stats"
						search={{
							variant: statsLink.variant,
							variantKey: statsLink.variantKey,
							statsBucketId: statsLink.statsBucketId,
							timeBucket: TimeBucket.ALLTIME,
						}}
						variant="h5"
						underline="hover"
						sx={{ fontWeight: 700, lineHeight: 1.1 }}
					>
						{title}
					</TextLink>
				) : (
					<Typography variant="h5" sx={{ fontWeight: 700, lineHeight: 1.1 }}>
						{title}
					</Typography>
				)}
			</Stack>
			<Stack spacing={1}>
				{players.length === 0 && (
					<Typography variant="body2" color="textSecondary">
						No qualifying players.
					</Typography>
				)}
				{players.map((entry, index) => (
					<Stack
						key={entry.player.steamId}
						direction="row"
						spacing={1}
						alignItems="center"
						justifyContent="space-between"
					>
						<Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
							<RankBadge index={index} />
							<PersonCell
								steamId={entry.player.steamId}
								personaName={entry.player.name}
								avatarHash={entry.player.avatarHash}
							/>
						</Stack>
						<Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexShrink: 0 }}>
							<Typography variant="body2" title="Kills" sx={{ textAlign: "right", minWidth: 40 }}>
								<CompactNumber value={entry.kills} />
							</Typography>
							{showPoints && (
								<Typography
									variant="body2"
									color="textSecondary"
									title="Points"
									sx={{ textAlign: "right", minWidth: 56 }}
								>
									<CompactNumber value={entry.points ?? 0} />
								</Typography>
							)}
						</Stack>
					</Stack>
				))}
			</Stack>
		</Paper>
	);
}

// Podium positions get a medal; lower ranks show their number instead.
function RankBadge({ index }: { index: number }) {
	const badgeSx = {
		width: 32,
		height: 32,
		display: "flex",
		alignItems: "center",
		justifyContent: "center",
		flexShrink: 0,
	};
	if (index < medalColours.length) {
		return (
			<Tooltip title={`#${index + 1}`}>
				<Box sx={badgeSx}>
					<EmojiEventsIcon sx={{ fontSize: 28, color: medalColours[index] ?? "text.secondary" }} />
				</Box>
			</Tooltip>
		);
	}
	return (
		<Box sx={badgeSx}>
			<Typography variant="body2" color="textSecondary" sx={{ lineHeight: 1 }}>
				{index + 1}
			</Typography>
		</Box>
	);
}

function BoxImage({ src, onError }: { src: string; onError: () => void }) {
	return (
		<Box
			component="img"
			src={src}
			alt=""
			onError={onError}
			sx={{
				width: 40,
				height: 40,
				objectFit: "contain",
				imageRendering: "pixelated",
				flexShrink: 0,
			}}
		/>
	);
}
