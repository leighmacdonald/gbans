import { useQuery } from "@connectrpc/connect-query";
import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Divider from "@mui/material/Divider";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import Grid from "@mui/system/Grid";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { modeLabel, SpeedrunEntry } from "../component/speedruns/SpeedrunEntry.tsx";
import { TextLink } from "../component/TextLink.tsx";
import type { SpeedrunGroup } from "../rpc/speedruns/v1/speedruns_pb.ts";
import { overallTopN } from "../rpc/speedruns/v1/speedruns-SpeedrunsService_connectquery.ts";

export const Route = createFileRoute("/_auth/speedruns/")({
	component: SpeedrunsOverviewPage,
	head: ({ match }) => ({
		meta: match.context.meta({
			title: "1000 Uncles Speedruns",
			description: "Fastest recorded runs per map and mode.",
		}),
	}),
});

const TOP_RUNS_PER_GROUP = 3;

type MapModes = {
	mapName: string;
	modes: SpeedrunGroup[];
};

function SpeedrunsOverviewPage() {
	const { data, isLoading, isError, error } = useQuery(overallTopN, { count: TOP_RUNS_PER_GROUP });

	const maps = useMemo<MapModes[]>(() => {
		const byMap = new Map<string, MapModes>();
		for (const group of data?.groups ?? []) {
			const mapName = group.map?.name ?? "unknown";
			const existing = byMap.get(mapName);
			if (existing) {
				existing.modes.push(group);
				continue;
			}
			byMap.set(mapName, { mapName, modes: [group] });
		}
		return [...byMap.values()].sort((a, b) => a.mapName.localeCompare(b.mapName));
	}, [data]);

	return (
		<Stack spacing={2}>
			<Paper sx={{ padding: 1.5, bgcolor: "primary.main", color: "common.white" }}>
				<Stack
					direction="row"
					spacing={1}
					useFlexGap
					sx={{ flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", rowGap: 0.5 }}
				>
					<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
						<EmojiEventsIcon />
						<Typography variant="h4" sx={{ fontWeight: 700, color: "inherit" }}>
							1000 Uncles Speedruns
						</Typography>
					</Stack>
					<Typography variant="body2" sx={{ color: "rgba(255, 255, 255, 0.78)" }}>
						Fastest {TOP_RUNS_PER_GROUP} runs for each map and mode
					</Typography>
				</Stack>
			</Paper>
			{isLoading && <LoadingPlaceholder height={200} />}
			{isError && <Alert severity="error">{error?.message ?? "Failed to load speedruns"}</Alert>}
			{!isLoading && !isError && maps.length === 0 && (
				<Alert severity="info">No 1000 Uncles runs have been recorded yet.</Alert>
			)}
			{!isLoading && !isError && maps.length > 0 && (
				<Grid container spacing={2}>
					{maps.map((entry) => (
						<Grid key={entry.mapName} size={{ xs: 12, lg: 6 }}>
							<MapSpeedrunsCard entry={entry} />
						</Grid>
					))}
				</Grid>
			)}
		</Stack>
	);
}

function MapSpeedrunsCard({ entry }: { entry: MapModes }) {
	const sortedModes = useMemo(
		() => [...entry.modes].sort((a, b) => a.category.localeCompare(b.category)),
		[entry.modes],
	);
	const [mode, setMode] = useState(sortedModes[0]?.category ?? "");
	const active = sortedModes.find((group) => group.category === mode) ?? sortedModes[0];

	if (!active) {
		return null;
	}

	return (
		<Paper sx={{ height: "100%", display: "flex", flexDirection: "column", overflow: "hidden" }}>
			<Box sx={{ padding: 1.5, bgcolor: "primary.main", color: "common.white" }}>
				<Stack
					direction="row"
					spacing={1}
					useFlexGap
					sx={{ flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between" }}
				>
					<Box sx={{ minWidth: 0 }}>
						<Typography variant="h5" sx={{ fontWeight: 700, lineHeight: 1.15 }}>
							<TextLink
								to="/speedruns/$mapName"
								params={{ mapName: entry.mapName }}
								underline="hover"
								sx={{ color: "inherit" }}
							>
								{entry.mapName}
							</TextLink>
						</Typography>
						<Typography variant="caption" sx={{ color: "rgba(255, 255, 255, 0.78)" }}>
							{active.totalRuns} {active.totalRuns === 1 ? "run" : "runs"} · {modeLabel(active.category)}
						</Typography>
					</Box>
					{sortedModes.length > 1 && (
						<ToggleButtonGroup
							size="small"
							exclusive
							value={active.category}
							onChange={(_, value: string | null) => {
								if (value) {
									setMode(value);
								}
							}}
							sx={{
								"& .MuiToggleButton-root": {
									color: "common.white",
									borderColor: "rgba(255, 255, 255, 0.4)",
									"&.Mui-selected": {
										bgcolor: "rgba(255, 255, 255, 0.28)",
										color: "common.white",
										"&:hover": { bgcolor: "rgba(255, 255, 255, 0.38)" },
									},
								},
							}}
						>
							{sortedModes.map((group) => (
								<ToggleButton key={group.category} value={group.category}>
									{modeLabel(group.category)}
								</ToggleButton>
							))}
						</ToggleButtonGroup>
					)}
				</Stack>
			</Box>
			<Stack sx={{ padding: 1.5 }} divider={<Divider flexItem />} spacing={1.25}>
				{active.speedruns.map((run) => (
					<SpeedrunEntry key={run.speedrunId} run={run} />
				))}
			</Stack>
		</Paper>
	);
}
