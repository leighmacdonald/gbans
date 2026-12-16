import SearchIcon from "@mui/icons-material/Search";
import InputAdornment from "@mui/material/InputAdornment";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { createFileRoute, Outlet, redirect, useLocation } from "@tanstack/react-router";
import { useState } from "react";
import { ButtonLink } from "../component/ButtonLink.tsx";
import { LeaderboardBucketSelect } from "../component/stats/LeaderboardBucketSelect.tsx";
import { LeadersFilterContext } from "../contexts/LeadersFilterContext.tsx";
import { useLeadersBucket } from "../hooks/useLeadersBucket.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { ensureFeatureEnabled } from "../util/features.ts";

export const Route = createFileRoute("/_auth/leaders")({
	component: LeadersLayout,
	beforeLoad: ({ context }) => {
		ensureFeatureEnabled(context.appInfo.statsEnabled);
		if (!context.auth?.hasPermission(Permission.STATS_READ)) {
			throw redirect({ to: "/permission" });
		}
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Top Leaders", description: "All-time top players." }),
	}),
});

const tabs = [
	{ to: "/leaders/overall", label: "Overall" },
	{ to: "/leaders/classes", label: "Classes" },
	{ to: "/leaders/weapons", label: "Weapons" },
] as const;

function LeadersLayout() {
	const location = useLocation();
	const { bucketID, setBucket, enabledBuckets, isLoadingBuckets } = useLeadersBucket();
	const [filter, setFilter] = useState("");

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
						<Typography variant="h4" sx={{ fontWeight: 700 }}>
							Top Leaders
						</Typography>
						<LeaderboardBucketSelect
							buckets={enabledBuckets}
							value={bucketID}
							onChange={setBucket}
							disabled={isLoadingBuckets}
						/>
					</Stack>
					<Stack direction="row" spacing={1} useFlexGap alignItems="center" sx={{ flexWrap: "wrap" }}>
						{tabs.map((tab) => (
							<ButtonLink
								key={tab.to}
								to={tab.to}
								search={{ statsBucketId: bucketID }}
								variant={location.pathname === tab.to ? "contained" : "outlined"}
							>
								{tab.label}
							</ButtonLink>
						))}
						{location.pathname === "/leaders/weapons" && (
							<TextField
								size="small"
								label="Filter weapons"
								value={filter}
								onChange={(event) => setFilter(event.target.value)}
								slotProps={{
									input: {
										startAdornment: (
											<InputAdornment position="start">
												<SearchIcon />
											</InputAdornment>
										),
									},
								}}
							/>
						)}
					</Stack>
				</Stack>
			</Paper>
			<LeadersFilterContext.Provider value={{ filter, setFilter }}>
				<Outlet />
			</LeadersFilterContext.Provider>
		</Stack>
	);
}
