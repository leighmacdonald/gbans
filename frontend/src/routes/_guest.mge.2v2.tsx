/** biome-ignore-all lint/correctness/noChildrenProp: ts-form made me do it! */

import { useQuery } from "@connectrpc/connect-query";
import Grid from "@mui/material/Grid";
import Typography from "@mui/material/Typography";
import { createFileRoute, stripSearchParams, useNavigate } from "@tanstack/react-router";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import { useCallback, useMemo } from "react";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import { FilteredPlayerCell } from "../component/table/FilteredPlayerCell.tsx";
import {
	createDefaultTableOptions,
	makeRowActionsDefOptions,
	makeSchemaDefaults,
	makeSchemaState,
	type OnChangeFn,
	type setColumnFilter,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { type Duel, DuelMode } from "../rpc/mge/v1/mge_pb.ts";
import { getHistory } from "../rpc/mge/v1/mge-MGEService_connectquery.ts";
import { mgeFilter, mgePlayerFilter } from "../util/mge.ts";
import { renderTimestamp } from "../util/time.ts";

const columnHelper = createMRTColumnHelper<Duel>();
const defaultOptions = createDefaultTableOptions<Duel>();
const defaultValues = makeSchemaDefaults({ defaultColumn: "gameTime" });
const validateSearch = makeSchemaState("gameTime");

const ratingCell = ({ cell }: CellProps) => <Typography>{cell.getValue()}</Typography>;

const playerLinkCell = (
	search: Parameters<typeof setColumnFilter>[0],
	filterId: string,
	steamId: string,
	avatarHash: string,
	personaName: string,
) => (
	<FilteredPlayerCell
		to={"/mge/2v2"}
		steamId={steamId}
		avatarHash={avatarHash}
		personaName={personaName}
		filterId={filterId}
		search={search}
	/>
);

const winnerCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<Duel>) =>
	playerLinkCell(
		search,
		"winner",
		row.original.winner,
		row.original.winnerAvatarHash,
		row.original.winnerPersonaName,
	);

const winner2Cell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<Duel>) =>
	playerLinkCell(
		search,
		"winner2",
		row.original.winner2,
		row.original.winner2AvatarHash,
		row.original.winner2PersonaName,
	);

const loserCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<Duel>) =>
	playerLinkCell(search, "loser", row.original.loser, row.original.loserAvatarHash, row.original.loserPersonaName);

const loser2Cell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<Duel>) =>
	playerLinkCell(
		search,
		"loser2",
		row.original.loser2,
		row.original.loser2AvatarHash,
		row.original.loser2PersonaName,
	);

export const Route = createFileRoute("/_guest/mge/2v2")({
	component: MGEOverall,
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "MGE 2v2", description: "MGE 2v2 match history and rankings." }),
	}),
});

function MGEOverall() {
	const navigate = useNavigate();
	const search = Route.useSearch();

	// This page shows team duels: without the mode the request defaults to 1v1.
	const winnerFilter = mgePlayerFilter(search, "winner");
	const winner2Filter = mgePlayerFilter(search, "winner2");
	const loserFilter = mgePlayerFilter(search, "loser");
	const loser2Filter = mgePlayerFilter(search, "loser2");
	const { data, isLoading, isError, isRefetching } = useQuery(getHistory, {
		mode: DuelMode.TWO_VS_TWO,
		filter: mgeFilter(search),
		...(winnerFilter ? { winner: winnerFilter } : {}),
		...(winner2Filter ? { winner2: winner2Filter } : {}),
		...(loserFilter ? { loser: loserFilter } : {}),
		...(loser2Filter ? { loser2: loser2Filter } : {}),
	});

	const setSorting: OnChangeFn<MRT_SortingState> = useCallback(
		(updater) => {
			navigate({
				to: Route.fullPath,
				search: {
					...search,
					sorting: typeof updater === "function" ? updater(search.sorting ?? []) : updater,
				},
			});
		},
		[search, navigate],
	);

	const setColumnFilters: OnChangeFn<MRT_ColumnFiltersState> = useCallback(
		(updater) => {
			navigate({
				to: Route.fullPath,
				search: {
					...search,
					columnFilters: typeof updater === "function" ? updater(search.columnFilters ?? []) : updater,
				},
			});
		},
		[search, navigate],
	);

	const setPagination: OnChangeFn<MRT_PaginationState> = useCallback(
		(updater) => {
			navigate({
				to: Route.fullPath,
				search: {
					...search,
					pagination:
						typeof updater === "function"
							? updater(search.pagination ?? { pageIndex: 0, pageSize: 50 })
							: updater,
				},
			});
		},
		[search, navigate],
	);
	const columns = useMemo(
		() => [
			columnHelper.accessor("duelId", {
				header: "Rating",
				grow: false,
				Cell: ratingCell,
			}),
			columnHelper.accessor("winner", {
				grow: true,
				header: "Winner",
				Cell: winnerCell.bind(undefined, search),
			}),
			columnHelper.accessor("winner2", {
				grow: true,
				header: "Winner2",
				Cell: winner2Cell.bind(undefined, search),
			}),
			columnHelper.accessor("loser", {
				grow: true,
				header: "Loser",
				Cell: loserCell.bind(undefined, search),
			}),
			columnHelper.accessor("loser2", {
				grow: true,
				header: "Loser2",
				Cell: loser2Cell.bind(undefined, search),
			}),
			columnHelper.accessor("winnerScore", {
				enableColumnFilter: false,
				grow: false,
				header: "W.Score",
			}),
			columnHelper.accessor("loserScore", {
				enableColumnFilter: false,
				grow: false,
				header: "L.Score",
			}),
			columnHelper.accessor("winLimit", {
				enableColumnFilter: false,
				grow: false,
				header: "Winlimit",
			}),
			columnHelper.accessor("gameTime", {
				enableColumnFilter: false,
				grow: false,
				header: "Game Time",
				Cell: ({ row }) => renderTimestamp(row.original.gameTime),
			}),
			columnHelper.accessor("mapName", {
				enableColumnFilter: false,
				grow: false,
				header: "Map Name",
			}),
			columnHelper.accessor("arenaName", {
				enableColumnFilter: false,
				grow: false,
				header: "Arena Name",
			}),
		],
		[search],
	);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.history ?? [],
		rowCount: Number(data?.count ?? 0),
		enableFilters: true,
		enableHiding: true,
		enableFacetedValues: true,
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		manualFiltering: true,
		manualPagination: true,
		manualSorting: true,
		displayColumnDefOptions: makeRowActionsDefOptions(2),
		state: {
			isLoading: isLoading || isRefetching,
			showProgressBars: isRefetching,
			showAlertBanner: isError,
			columnFilters: search.columnFilters,
			pagination: search.pagination,
			sorting: search.sorting,
		},
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				demoId: false,
				serverId: true,
				createdOn: true,
				winlimit: false,
			},
		},
	});
	return (
		<Grid container>
			<Grid size={{ xs: 12 }}>
				<SortableTable table={table} title={"MGE 2v2 Match History"} />
			</Grid>
		</Grid>
	);
}
