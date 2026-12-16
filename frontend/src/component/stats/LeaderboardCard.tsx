import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { PersonDisplay } from "../../rpc/person/v1/person_core_pb.ts";
import { TimeBucket, type Variant } from "../../rpc/stats/v1/stats_pb.ts";
import { CompactNumber } from "../CompactNumber.tsx";
import { hasMedal, MedalIcon } from "../MedalIcon.tsx";
import { PersonCell } from "../PersonCell.tsx";
import { TextLink } from "../TextLink.tsx";

export type LeaderboardPlayer = {
	player: PersonDisplay;
	value: number;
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
	valueLabel?: string;
	statsLink?: LeaderboardStatsLink;
};

export function LeaderboardCard({
	title,
	iconUrl,
	players,
	showPoints = false,
	valueLabel = "Kills",
	statsLink,
}: LeaderboardCardProps) {
	const [iconFailed, setIconFailed] = useState(false);

	return (
		<Paper sx={{ height: "100%", overflow: "hidden" }}>
			<Box
				sx={{
					display: "flex",
					alignItems: "center",
					gap: 1,
					minHeight: 56,
					paddingX: 2,
					paddingY: 1,
					backgroundColor: "primary.main",
					color: "common.white",
				}}
			>
				{iconUrl && (
					<Box
						sx={{
							width: 40,
							height: 40,
							flexShrink: 0,
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
						}}
					>
						{iconFailed ? (
							<Box
								sx={{
									width: 40,
									height: 40,
									borderRadius: 1,
									display: "flex",
									alignItems: "center",
									justifyContent: "center",
									backgroundColor: "rgba(255, 255, 255, 0.16)",
								}}
							>
								<Typography aria-hidden sx={{ fontWeight: 700, lineHeight: 1 }}>
									{title.charAt(0).toUpperCase()}
								</Typography>
							</Box>
						) : (
							<BoxImage src={iconUrl} onError={() => setIconFailed(true)} />
						)}
					</Box>
				)}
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
						sx={{ color: "inherit", fontWeight: 700, lineHeight: 1.1, minWidth: 0 }}
					>
						{title}
					</TextLink>
				) : (
					<Typography variant="h5" sx={{ fontWeight: 700, lineHeight: 1.1, minWidth: 0 }}>
						{title}
					</Typography>
				)}
			</Box>
			<Stack spacing={1} sx={{ padding: 2 }}>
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
						sx={{ alignItems: "center", justifyContent: "space-between" }}
					>
						<Stack direction="row" spacing={1} sx={{ alignItems: "center", minWidth: 0 }}>
							<RankBadge index={index} />
							<PersonCell
								steamId={entry.player.steamId}
								personaName={entry.player.name}
								avatarHash={entry.player.avatarHash}
							/>
						</Stack>
						<Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexShrink: 0 }}>
							<Typography variant="body2" title={valueLabel} sx={{ textAlign: "right", minWidth: 40 }}>
								<CompactNumber value={entry.value} />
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
	if (hasMedal(index)) {
		return (
			<Box sx={badgeSx}>
				<MedalIcon index={index} />
			</Box>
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
