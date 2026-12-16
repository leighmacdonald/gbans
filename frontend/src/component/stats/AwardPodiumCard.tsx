import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import type { AwardWinner } from "../../rpc/stats/v1/stats_pb.ts";
import { avatarHashToURL } from "../../util/strings.ts";
import { friendlyWeaponName } from "../../util/weapons.ts";
import { CompactNumber } from "../CompactNumber.tsx";

type AwardPodiumCardProps = {
	title: string;
	verb: string;
	winners: AwardWinner[];
	// variant is the weapon code for per-weapon awards, empty otherwise.
	variant?: string;
};

/**
 * One award with its top three placings. First place is shown as a large
 * highlighted hero row; second and third are compact rows underneath.
 */
export function AwardPodiumCard({ title, verb, winners, variant }: AwardPodiumCardProps) {
	const [first, ...rest] = winners;

	return (
		<Paper sx={{ padding: 2, height: "100%", overflow: "hidden", display: "flex", flexDirection: "column" }}>
			<Stack spacing={0.25} sx={{ marginBottom: 1.5 }}>
				<Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
					{variant ? `Top ${friendlyWeaponName(variant)}` : title}
				</Typography>
				<Typography variant="caption" color="textSecondary">
					most {verb}
				</Typography>
			</Stack>

			{!first && (
				<Typography variant="body2" color="textSecondary" sx={{ marginTop: "auto" }}>
					No qualifying players.
				</Typography>
			)}

			{first && <WinnerHero winner={first} />}

			{rest.length > 0 && (
				<Stack spacing={0.75} sx={{ marginTop: 1.5, paddingTop: 1.5, borderTop: 1, borderColor: "divider" }}>
					{rest.map((winner) => (
						<RunnerUpRow key={winner.rank} winner={winner} />
					))}
				</Stack>
			)}
		</Paper>
	);
}

// WinnerHero is the highlighted, larger first place.
function WinnerHero({ winner }: { winner: AwardWinner }) {
	return (
		<Box
			sx={{
				display: "flex",
				alignItems: "center",
				gap: 1.5,
				padding: 1.25,
				borderRadius: 1,
				background: (theme) =>
					`linear-gradient(135deg, ${theme.palette.warning.main}22 0%, ${theme.palette.warning.main}08 100%)`,
				border: 1,
				borderColor: "warning.main",
			}}
		>
			<Avatar
				src={avatarHashToURL(winner.player?.avatarHash, "medium")}
				alt={winner.player?.name}
				variant="rounded"
				slotProps={{ img: { loading: "lazy" } }}
				sx={{ width: 56, height: 56, flexShrink: 0 }}
			>
				{(winner.player?.name ?? "?").charAt(0)}
			</Avatar>
			<Box sx={{ minWidth: 0, flexGrow: 1 }}>
				<Typography variant="caption" sx={{ color: "warning.main", fontWeight: 700, letterSpacing: 1 }}>
					#1
				</Typography>
				<PlayerName winner={winner} variant="h6" sx={{ fontWeight: 700, fontSize: "1.15rem" }} />
			</Box>
			<CountBadge winner={winner} variant="h6" />
		</Box>
	);
}

// RunnerUpRow is a compact second or third place.
function RunnerUpRow({ winner }: { winner: AwardWinner }) {
	return (
		<Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
			<Typography
				variant="caption"
				color="textSecondary"
				sx={{ width: 18, fontWeight: 700, flexShrink: 0, textAlign: "center" }}
			>
				#{winner.rank}
			</Typography>
			<Avatar
				src={avatarHashToURL(winner.player?.avatarHash, "small")}
				alt={winner.player?.name}
				variant="rounded"
				slotProps={{ img: { loading: "lazy" } }}
				sx={{ width: 28, height: 28, flexShrink: 0 }}
			>
				{(winner.player?.name ?? "?").charAt(0)}
			</Avatar>
			<Box sx={{ minWidth: 0, flexGrow: 1 }}>
				<PlayerName winner={winner} variant="body2" />
			</Box>
			<CountBadge winner={winner} variant="body2" />
		</Box>
	);
}

function PlayerName({
	winner,
	variant,
	sx,
}: {
	winner: AwardWinner;
	variant: "h6" | "body2";
	sx?: { fontWeight?: number; fontSize?: string };
}) {
	const name = winner.player?.name ?? "Unknown";

	return (
		<Link
			href={`/profile/${winner.player?.steamId ?? ""}`}
			variant={variant}
			underline="hover"
			sx={{
				display: "-webkit-box",
				overflow: "hidden",
				WebkitLineClamp: 2,
				WebkitBoxOrient: "vertical",
				wordBreak: "break-word",
				color: "text.primary",
				...sx,
			}}
		>
			{name}
		</Link>
	);
}

function CountBadge({ winner, variant }: { winner: AwardWinner; variant: "h6" | "body2" }): ReactNode {
	return (
		<Typography
			variant={variant}
			title="Count"
			sx={{ flexShrink: 0, fontWeight: 700, textAlign: "right", minWidth: 40 }}
		>
			<CompactNumber value={Number(winner.count)} />
		</Typography>
	);
}
