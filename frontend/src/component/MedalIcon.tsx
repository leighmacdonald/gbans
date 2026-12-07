import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import Box from "@mui/material/Box";
import Tooltip from "@mui/material/Tooltip";

// Podium colours shared by every leaderboard: gold, silver and bronze.
export const medalColours = ["#FFD700", "#C0C0C0", "#CD7F32"] as const;

export const hasMedal = (index: number) => index >= 0 && index < medalColours.length;

/** Trophy shown for the three podium positions, e.g. the top 3 players. */
export function MedalIcon({ index, size = 28 }: { index: number; size?: number }) {
	if (!hasMedal(index)) {
		return null;
	}

	return (
		<Tooltip title={`#${index + 1}`}>
			<Box sx={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
				<EmojiEventsIcon sx={{ fontSize: size, color: medalColours[index] }} />
			</Box>
		</Tooltip>
	);
}
