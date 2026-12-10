import { useQuery } from "@connectrpc/connect-query";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Divider from "@mui/material/Divider";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ButtonLink } from "../component/ButtonLink.tsx";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { modeLabel, SpeedrunEntry } from "../component/speedruns/SpeedrunEntry.tsx";
import { mapSpeedruns } from "../rpc/speedruns/v1/speedruns-SpeedrunsService_connectquery.ts";

export const Route = createFileRoute("/_auth/speedruns/$mapName")({
	component: MapSpeedrunsPage,
	head: ({ match }) => ({
		meta: match.context.meta({
			title: `${match.params.mapName} · 1000 Uncles Speedruns`,
			description: `All recorded 1000 Uncles speedruns for ${match.params.mapName}.`,
		}),
	}),
});

function MapSpeedrunsPage() {
	const { mapName } = Route.useParams();

	const { data, isLoading, isError, error } = useQuery(mapSpeedruns, { mapName });

	const modes = useMemo(() => {
		const grouped = new Map<string, { category: string; speedruns: NonNullable<typeof data>["speedruns"] }>();
		for (const run of data?.speedruns ?? []) {
			const existing = grouped.get(run.category);
			if (existing) {
				existing.speedruns.push(run);
				continue;
			}
			grouped.set(run.category, { category: run.category, speedruns: [run] });
		}

		return [...grouped.values()].sort((a, b) => a.category.localeCompare(b.category));
	}, [data]);

	const [mode, setMode] = useState("");

	const active = modes.find((group) => group.category === mode) ?? modes[0];

	return (
		<Stack spacing={2}>
			<Paper sx={{ padding: 1.5, bgcolor: "primary.main", color: "common.white" }}>
				<Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
					<ButtonLink
						to="/speedruns"
						variant="text"
						size="small"
						startIcon={<ArrowBackIcon />}
						sx={{ color: "inherit" }}
					>
						All maps
					</ButtonLink>
					<Divider orientation="vertical" flexItem sx={{ borderColor: "rgba(255, 255, 255, 0.4)" }} />
					<EmojiEventsIcon />
					<Typography variant="h4" sx={{ fontWeight: 700, color: "inherit" }}>
						{mapName}
					</Typography>
					<Box sx={{ flexGrow: 1 }} />
					<Typography variant="body2" sx={{ color: "rgba(255, 255, 255, 0.78)" }}>
						All recorded runs for this map
					</Typography>
				</Stack>
			</Paper>
			{isLoading && <LoadingPlaceholder height={200} />}
			{isError && <Alert severity="error">{error?.message ?? "Failed to load speedruns"}</Alert>}
			{!isLoading && !isError && active == null && (
				<Alert severity="info">No runs recorded for this map yet.</Alert>
			)}
			{!isLoading && !isError && active != null && (
				<Paper sx={{ padding: 2 }}>
					<Stack
						direction="row"
						spacing={1}
						useFlexGap
						sx={{ flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}
					>
						<Typography variant="caption" color="textSecondary">
							{active.speedruns.length} {active.speedruns.length === 1 ? "run" : "runs"} ·{" "}
							{modeLabel(active.category)}
						</Typography>
						{modes.length > 1 && (
							<ToggleButtonGroup
								size="small"
								exclusive
								value={active.category}
								onChange={(_, value: string | null) => {
									if (value) {
										setMode(value);
									}
								}}
							>
								{modes.map((group) => (
									<ToggleButton key={group.category} value={group.category}>
										{modeLabel(group.category)}
									</ToggleButton>
								))}
							</ToggleButtonGroup>
						)}
					</Stack>
					<Divider sx={{ mt: 1.5, mb: 1 }} />
					<Stack divider={<Divider flexItem />} spacing={1.25}>
						{active.speedruns.map((run) => (
							<SpeedrunEntry key={run.speedrunId} run={run} />
						))}
					</Stack>
				</Paper>
			)}
		</Stack>
	);
}
