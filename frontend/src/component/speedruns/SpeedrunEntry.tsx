import type { Duration } from "@bufbuild/protobuf/wkt";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import PageviewIcon from "@mui/icons-material/Pageview";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { formatDistanceToNowStrict } from "date-fns/formatDistanceToNowStrict";
import prettyMilliseconds from "pretty-ms";
import type { Participant, Speedrun } from "../../rpc/speedruns/v1/speedruns_pb.ts";
import { avatarHashToURL } from "../../util/strings.ts";
import { isEmptyDate, renderTimestamp } from "../../util/time.ts";
import { emptyOrNullString } from "../../util/types.ts";
import { IconButtonLink } from "../IconButtonLink.tsx";
import { hasMedal, MedalIcon } from "../MedalIcon.tsx";
import { TextLink } from "../TextLink.tsx";

export const modeLabel = (category: string) => category.replace(/_/g, "v");

// topScorers returns the highest scoring players of the run.
export const topScorers = (run: Speedrun, count = 3): Participant[] =>
	[...run.participants]
		.sort((a, b) => b.points - a.points || a.personaName.localeCompare(b.personaName))
		.slice(0, count);

export const formatRunDuration = (duration?: Duration): string => {
	if (!duration) {
		return "-";
	}
	const ms = Number(duration.seconds) * 1000 + Math.floor(duration.nanos / 1e6);

	return prettyMilliseconds(ms, { colonNotation: true, secondsDecimalDigits: 2 });
};

export function RankBadge({ rank }: { rank: number }) {
	if (hasMedal(rank - 1)) {
		return (
			<Box sx={{ width: 26, height: 26, display: "grid", placeItems: "center", flex: "0 0 auto" }}>
				<MedalIcon index={rank - 1} size={26} />
			</Box>
		);
	}

	return (
		<Box
			sx={{
				width: 26,
				height: 26,
				flex: "0 0 auto",
				borderRadius: "50%",
				display: "grid",
				placeItems: "center",
				fontWeight: 700,
				fontSize: "0.78rem",
				bgcolor: "action.selected",
				color: "text.secondary",
			}}
		>
			{rank}
		</Box>
	);
}

export function RunnerChip({ participant, index }: { participant: Participant; index: number }) {
	const name = emptyOrNullString(participant.personaName) ? String(participant.steamId) : participant.personaName;

	return (
		<Stack direction="row" spacing={0.5} sx={{ flex: "0 1 auto", maxWidth: 220, alignItems: "center" }}>
			<MedalIcon index={index} size={18} />
			<Tooltip title={`${name} · ${participant.points} pts`}>
				<Avatar
					src={avatarHashToURL(participant.avatarHash, "small")}
					alt={name}
					sx={{ width: 20, height: 20, flex: "0 0 auto" }}
				>
					P
				</Avatar>
			</Tooltip>
			<TextLink
				to="/profile/$steamId"
				params={{ steamId: String(participant.steamId) }}
				variant="body2"
				noWrap
				sx={{
					maxWidth: 168,
					overflow: "hidden",
					textOverflow: "ellipsis",
				}}
			>
				{name}
			</TextLink>
		</Stack>
	);
}

export function SpeedrunEntry({ run }: { run: Speedrun }) {
	const createdOn = run.createdOn ? timestampDate(run.createdOn) : undefined;
	const missingDate = !createdOn || isEmptyDate(createdOn);

	return (
		<Box>
			<Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
				<RankBadge rank={run.rank} />
				<Typography sx={{ fontFamily: "monospace", fontWeight: 700, fontSize: "1.05rem", lineHeight: 1.2 }}>
					{formatRunDuration(run.duration)}
				</Typography>
				<Box sx={{ flexGrow: 1 }} />
				<Tooltip title={missingDate ? "" : renderTimestamp(run.createdOn)}>
					<Typography variant="caption" color="textSecondary" sx={{ whiteSpace: "nowrap" }}>
						{missingDate ? "-" : formatDistanceToNowStrict(createdOn, { addSuffix: true })}
					</Typography>
				</Tooltip>
				{run.matchId ? (
					<Tooltip title="View match">
						<Box component="span" sx={{ display: "flex" }}>
							<IconButtonLink
								to="/match/$matchId"
								params={{ matchId: run.matchId }}
								size="small"
								sx={(theme) => ({
									color: theme.mode === "dark" ? "rgba(245, 231, 222, 0.9)" : undefined,
								})}
							>
								<PageviewIcon fontSize="small" />
							</IconButtonLink>
						</Box>
					</Tooltip>
				) : null}
			</Stack>
			<Stack
				direction="row"
				spacing={1}
				sx={{
					mt: 0.5,
					pl: { xs: 0, sm: 4.5 },
					flexWrap: "wrap",
					rowGap: 0.5,
					alignItems: "center",
				}}
			>
				{topScorers(run).map((participant, index) => (
					<RunnerChip key={String(participant.steamId)} participant={participant} index={index} />
				))}
			</Stack>
		</Box>
	);
}
