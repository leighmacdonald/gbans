/** biome-ignore-all lint/correctness/noChildrenProp: ts-form made me do it! */

import { useQuery } from "@connectrpc/connect-query";
import Filter1Icon from "@mui/icons-material/Filter1";
import Filter2Icon from "@mui/icons-material/Filter2";
import Grid from "@mui/material/Grid";
import Tooltip from "@mui/material/Tooltip";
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
import { IconButtonLink } from "../component/IconButtonLink.tsx";
import { PersonCell } from "../component/PersonCell.tsx";
import { RowActionContainer } from "../component/RowActionContainer.tsx";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import {
	createDefaultTableOptions,
	makeRowActionsDefOptions,
	makeSchemaDefaults,
	makeSchemaState,
	type OnChangeFn,
	setColumnFilter,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import type { PlayerStats } from "../rpc/mge/v1/mge_pb.ts";
import { getRatingsOverall } from "../rpc/mge/v1/mge-MGEService_connectquery.ts";
import { ensureFeatureEnabled } from "../util/features.ts";
import { mgeFilter, mgePlayerFilter } from "../util/mge.ts";
import { renderTimestamp } from "../util/time.ts";

const columnHelper = createMRTColumnHelper<PlayerStats>();

const ratingCell = ({ cell }: CellProps) => <Typography>{cell.getValue()}</Typography>;

const playerCell = ({ row }: RowProps<PlayerStats>) => (
	<PersonCell
		steamId={row.original.steamId}
		avatarHash={row.original.avatarHash}
		personaName={row.original.personaName}
	/>
);
const defaultOptions = createDefaultTableOptions<PlayerStats>();
const defaultValues = makeSchemaDefaults({ defaultColumn: "rating" });
const validateSearch = makeSchemaState("rating");

export const Route = createFileRoute("/_guest/mge/")({
	component: MGEOverall,
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	beforeLoad: ({ context }) => {
		ensureFeatureEnabled(context.appInfo.mgeEnabled);
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "MGE Standings", description: "MGE duel rankings and standings." }),
	}),
});

function MGEOverall() {
	const navigate = useNavigate();
	const search = Route.useSearch();

	// Paging, sorting and the player filter are all applied server side.
	const steamIdFilter = mgePlayerFilter(search, "steamId");
	const { data, isLoading, isError, isRefetching } = useQuery(getRatingsOverall, {
		filter: mgeFilter(search),
		...(steamIdFilter ? { steamId: steamIdFilter } : {}),
	});

	const setSorting: OnChangeFn<MRT_SortingState> = useCallback(
		async (updater) => {
			await navigate({
				to: "/mge",
				search: {
					...search,
					sorting: typeof updater === "function" ? updater(search.sorting ?? []) : updater,
				},
			});
		},
		[search, navigate],
	);

	const setColumnFilters: OnChangeFn<MRT_ColumnFiltersState> = useCallback(
		async (updater) => {
			await navigate({
				to: "/mge",
				search: {
					...search,
					columnFilters: typeof updater === "function" ? updater(search.columnFilters ?? []) : updater,
				},
			});
		},
		[search, navigate],
	);

	const setPagination: OnChangeFn<MRT_PaginationState> = useCallback(
		async (updater) => {
			await navigate({
				to: "/mge",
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
	const columns = useMemo(() => {
		return [
			columnHelper.accessor("rating", {
				header: "Rating",
				grow: false,
				Cell: ratingCell,
			}),
			columnHelper.accessor("steamId", {
				grow: true,
				header: "Player",
				Cell: playerCell,
			}),
			columnHelper.accessor("wins", {
				enableColumnFilter: false,
				grow: false,
				header: "Wins",
			}),
			columnHelper.accessor("losses", {
				enableColumnFilter: false,
				grow: false,
				header: "Loses",
			}),
			columnHelper.accessor("lastPlayed", {
				header: "Last Played",
				enableColumnFilter: false,
				enableSorting: false,
				grow: false,
				Cell: ({ cell }) => renderTimestamp(cell.getValue()),
			}),
		];
	}, []);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.stats ?? [],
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
		enableRowNumbers: true,
		displayColumnDefOptions: makeRowActionsDefOptions(2),
		state: {
			isLoading: isLoading || isRefetching,
			showProgressBars: isRefetching,
			showAlertBanner: isError,
			columnFilters: search.columnFilters,
			pagination: search.pagination,
			sorting: search.sorting,
		},
		enableRowActions: true,
		renderRowActions: ({ row }) => (
			<RowActionContainer>
				<Tooltip title={"1v1 History"} key={1}>
					<IconButtonLink
						color="primary"
						to={"/mge/1v1"}
						search={setColumnFilter(search, "winner", row.original.steamId)}
					>
						<Filter1Icon />
					</IconButtonLink>
				</Tooltip>
				<Tooltip title={"2v2 History"} key={2}>
					<IconButtonLink
						color="secondary"
						to={"/mge/2v2"}
						search={setColumnFilter(search, "winner", row.original.steamId)}
					>
						<Filter2Icon />
					</IconButtonLink>
				</Tooltip>
			</RowActionContainer>
		),
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				demoId: false,
				serverId: true,
				createdOn: true,
			},
		},
	});
	return (
		<Grid container>
			<Grid size={{ xs: 12 }}>
				<SortableTable table={table} title={"MGE Overall Rankings"} />
			</Grid>
		</Grid>
	);
}
