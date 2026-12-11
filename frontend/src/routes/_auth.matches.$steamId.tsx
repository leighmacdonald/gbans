import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import HistoryIcon from "@mui/icons-material/History";
import PageviewIcon from "@mui/icons-material/Pageview";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Grid from "@mui/material/Grid";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { createFileRoute, stripSearchParams, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNowStrict } from "date-fns/formatDistanceToNowStrict";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import prettyMilliseconds from "pretty-ms";
import { useCallback, useMemo } from "react";
import type z from "zod/v4";
import { IconButtonLink } from "../component/IconButtonLink.tsx";
import { PersonCell } from "../component/PersonCell.tsx";
import { RowActionContainer } from "../component/RowActionContainer.tsx";
import { TextLink } from "../component/TextLink.tsx";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import {
	createDefaultTableOptions,
	makeRowActionsDefOptions,
	makeSchemaDefaults,
	makeSchemaState,
	type OnChangeFn,
	setColumnFilter,
	toDateColumnFilters,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { renderTableError } from "../error.tsx";
import { profile } from "../rpc/person/v1/person-PersonService_connectquery.ts";
import { servers } from "../rpc/servers/v1/servers-ServersService_connectquery.ts";
import type { PlayerMatchHistory } from "../rpc/stats/v1/stats_pb.ts";
import { matchesWithPlayer } from "../rpc/stats/v1/stats-StatsService_connectquery.ts";
import { blu, red } from "../theme.ts";
import { stringToColour } from "../util/colours.ts";
import { serverSelectOptions } from "../util/servers.ts";
import { toTitleCase } from "../util/strings.ts";
import { renderTimestamp } from "../util/time.ts";

const validateSearch = makeSchemaState("startTime");
const columnHelper = createMRTColumnHelper<PlayerMatchHistory>();
const defaultOptions = createDefaultTableOptions<PlayerMatchHistory>();
const defaultValues = makeSchemaDefaults({ defaultColumn: "startTime" });

const bucketCell = (search: z.infer<typeof validateSearch>, steamId: string, { cell }: CellProps<string>) => (
	<TextLink
		to={"/matches/$steamId"}
		params={{ steamId }}
		search={setColumnFilter(search, "bucketName", cell.getValue())}
		sx={{ color: stringToColour(cell.getValue() ?? "") }}
	>
		{toTitleCase(cell.getValue() ?? "")}
	</TextLink>
);

const startTimeCell = ({ cell }: CellProps<Timestamp>) => (
	<Tooltip
		title={formatDistanceToNowStrict(timestampDate(cell.getValue() as Timestamp), {
			addSuffix: true,
		})}
	>
		<Typography>{renderTimestamp(cell.getValue())}</Typography>
	</Tooltip>
);

const serverNameCell = (
	search: z.infer<typeof validateSearch>,
	steamId: string,
	{ row, cell }: CellProps<number> & RowProps<PlayerMatchHistory>,
) => (
	<Tooltip title={row.original.serverName}>
		<TextLink
			to={"/matches/$steamId"}
			params={{ steamId }}
			search={setColumnFilter(search, "serverId", [cell.getValue()])}
			sx={{ color: stringToColour(row.original.serverName ?? "") }}
		>
			{row.original.serverName}
		</TextLink>
	</Tooltip>
);

const mapNameCell = (search: z.infer<typeof validateSearch>, steamId: string, { cell }: CellProps<string>) => (
	<TextLink
		to={"/matches/$steamId"}
		params={{ steamId }}
		search={setColumnFilter(search, "mapName", cell.getValue())}
		sx={{ color: stringToColour(cell.getValue() ?? "") }}
	>
		{cell.getValue()}
	</TextLink>
);

const scoreCell = ({ row }: RowProps<PlayerMatchHistory>) => (
	<Typography variant={"body2"} sx={{ whiteSpace: "nowrap" }}>
		<Box component={"span"} sx={{ color: red, fontWeight: 700 }}>
			{row.original.scoreRed}
		</Box>
		{" – "}
		<Box component={"span"} sx={{ color: blu, fontWeight: 700 }}>
			{row.original.scoreBlu}
		</Box>
	</Typography>
);

const durationCell = ({ cell }: CellProps<number>) => (
	<Typography>{prettyMilliseconds(Number(cell.getValue()))}</Typography>
);

// filter values round-trip through the URL as strings, while the date picker
// produces Date objects, so coerce both when comparing against a timestamp.
const toMillis = (value: unknown): number | undefined => {
	if (value === null || value === undefined || value === "") {
		return undefined;
	}

	const date = value instanceof Date ? value : new Date(String(value));
	const ms = date.getTime();

	return Number.isNaN(ms) ? undefined : ms;
};

export const Route = createFileRoute("/_auth/matches/$steamId")({
	component: ProfileMatchesPage,
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Player Match History", description: "Match history for the player." }),
	}),
});

function ProfileMatchesPage() {
	const { steamId } = Route.useParams();
	const search = Route.useSearch();
	const navigate = useNavigate();

	const { data: serverList, isLoading: isLoadingServers } = useQuery(servers);

	const { data: profileData } = useQuery(profile, { steamId });

	const { data, isLoading, isError, error } = useQuery(
		matchesWithPlayer,
		{ steamId },
		{ enabled: !isLoadingServers },
	);

	const matches = useMemo(() => {
		const matchList = data?.matches ?? [];
		return matchList;
	}, [data]);

	const player = profileData?.profile?.player;

	const setSorting: OnChangeFn<MRT_SortingState> = useCallback(
		(updater) => {
			navigate({
				to: Route.fullPath,
				params: {
					steamId,
				},
				search: {
					...search,
					sorting: typeof updater === "function" ? updater(search.sorting ?? []) : updater,
				},
			});
		},
		[search, navigate, steamId],
	);

	const setColumnFilters: OnChangeFn<MRT_ColumnFiltersState> = useCallback(
		(updater) => {
			navigate({
				to: Route.fullPath,
				params: {
					steamId,
				},
				search: {
					...search,
					columnFilters: typeof updater === "function" ? updater(search.columnFilters ?? []) : updater,
				},
			});
		},
		[search, navigate, steamId],
	);

	const setPagination: OnChangeFn<MRT_PaginationState> = useCallback(
		(updater) => {
			navigate({
				to: Route.fullPath,
				params: {
					steamId,
				},
				search: {
					...search,
					pagination: search.pagination
						? typeof updater === "function"
							? updater(search.pagination)
							: updater
						: undefined,
				},
			});
		},
		[search, navigate, steamId],
	);

	const bucketOptions = useMemo(
		() =>
			Array.from(new Set(matches.map((match) => match.bucketName).filter(Boolean)))
				.toSorted((a, b) => a.localeCompare(b))
				.map((name) => ({ label: toTitleCase(name), value: name })),
		[matches],
	);

	const mapOptions = useMemo(
		() =>
			Array.from(new Set(matches.map((match) => match.mapName).filter(Boolean)))
				.toSorted((a, b) => a.localeCompare(b))
				.map((name) => ({ label: name, value: name })),
		[matches],
	);

	const columnFilters = useMemo<MRT_ColumnFiltersState>(
		() => toDateColumnFilters(search.columnFilters, ["startTime"]),
		[search.columnFilters],
	);

	const columns = useMemo(
		() => [
			columnHelper.accessor("bucketName", {
				grow: false,
				header: "Bucket",
				filterVariant: "select",
				filterSelectOptions: bucketOptions,
				Cell: bucketCell.bind(undefined, search, steamId),
			}),
			columnHelper.accessor("startTime", {
				header: "Created On",
				grow: false,
				filterVariant: "datetime-range",
				filterFn: (row, columnId, filterValue) => {
					const [start, end] = (filterValue ?? []) as [unknown, unknown];
					const startMs = toMillis(start);
					const endMs = toMillis(end);

					if (startMs === undefined && endMs === undefined) {
						return true;
					}

					const valueMs = timestampDate(row.getValue(columnId) as Timestamp).getTime();
					if (Number.isNaN(valueMs)) {
						return false;
					}

					if (startMs !== undefined && valueMs < startMs) {
						return false;
					}

					return !(endMs !== undefined && valueMs > endMs);
				},
				Cell: startTimeCell,
			}),

			columnHelper.accessor("serverId", {
				header: "Server",
				grow: true,
				enableSorting: false,
				filterVariant: "multi-select",
				filterSelectOptions: serverSelectOptions(serverList?.servers),
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.serverId);
				},
				Cell: serverNameCell.bind(undefined, search, steamId),
			}),

			columnHelper.accessor("mapName", {
				enableColumnFilter: true,
				enableSorting: false,
				grow: true,
				header: "Map",
				filterVariant: "select",
				filterSelectOptions: mapOptions,
				Cell: mapNameCell.bind(undefined, search, steamId),
			}),

			columnHelper.accessor("scoreRed", {
				header: "Score",
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: scoreCell,
			}),

			columnHelper.accessor("duration", {
				enableColumnFilter: false,
				enableSorting: false,
				grow: true,
				header: "Duration",
				Cell: durationCell,
			}),
		],
		[search, steamId, serverList, bucketOptions, mapOptions],
	);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: matches,
		enableFilters: true,
		enableFacetedValues: true,
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		displayColumnDefOptions: makeRowActionsDefOptions(1),
		state: {
			isLoading,
			showAlertBanner: isError,
			columnFilters,
			sorting: search.sorting,
			pagination: search.pagination,
		},
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				sourceId: false,
				targetId: true,
				reason: true,
				evadeOk: false,
				deleted: false,
				validUntil: true,
				createdOn: true,
				active: false,
				reportId: true,
				cidr: false,
			},
		},
		muiToolbarAlertBannerProps: renderTableError(error),
		enableRowActions: true,
		renderRowActions: ({ row }) => (
			<RowActionContainer>
				<Tooltip title={"View Match"} key={1}>
					<IconButtonLink color={"error"} to={"/match/$matchId"} params={{ matchId: row.original.matchId }}>
						<PageviewIcon />
					</IconButtonLink>
				</Tooltip>
			</RowActionContainer>
		),
	});
	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<Paper sx={{ padding: 2.5 }}>
					<Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: { sm: "center" } }}>
						<Box sx={{ flexGrow: 1 }}>
							<Typography variant="overline" color="textSecondary" sx={{ letterSpacing: 1.5 }}>
								Player Match History
							</Typography>
							<Box sx={{ marginTop: 0.5 }}>
								{player ? (
									<PersonCell
										steamId={player.steamId.toString()}
										personaName={player.name}
										avatarHash={player.avatarHash}
									/>
								) : (
									<Typography variant="h5" sx={{ fontWeight: 700 }}>
										{steamId}
									</Typography>
								)}
							</Box>
						</Box>
						<Chip
							label={`${matches.length} match${matches.length === 1 ? "" : "es"}`}
							size="small"
							variant="outlined"
						/>
					</Stack>
				</Paper>
			</Grid>
			<Grid size={{ xs: 12, md: 12 }}>
				<SortableTable table={table} title={"Match History"} iconLeft={<HistoryIcon />} />
			</Grid>
		</Grid>
	);
}
