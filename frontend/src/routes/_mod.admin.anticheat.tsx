/** biome-ignore-all lint/correctness/noChildrenProp: form needs it */
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import Grid from "@mui/material/Grid";
import Tooltip from "@mui/material/Tooltip";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import { type ReactNode, useCallback, useMemo } from "react";
import { TextLink } from "../component/TextLink.tsx";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import { FilteredPlayerCell } from "../component/table/FilteredPlayerCell.tsx";
import {
	createDefaultTableOptions,
	makeSchemaState,
	type OnChangeFn,
	setColumnFilter,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { TableCellString } from "../component/table/TableCellString.tsx";
import { Detection, type Entry } from "../rpc/anticheat/v1/anticheat_pb.ts";
import { query } from "../rpc/anticheat/v1/anticheat-AnticheatService_connectquery.ts";
import { servers } from "../rpc/servers/v1/servers-ServersService_connectquery.ts";
import { stringToColour } from "../util/colours.ts";
import { enumValues } from "../util/lists.ts";
import { serverSelectOptions } from "../util/servers.ts";
import { detectionString } from "../util/strings.ts";
import { renderTimestamp } from "../util/time.ts";
import { emptyOrNullString } from "../util/types.ts";

const validateSearch = makeSchemaState("anticheatId");

export const Route = createFileRoute("/_mod/admin/anticheat")({
	component: AdminAnticheat,
	validateSearch,
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Anti-Cheat Logs", description: "Browse anti-cheat violation logs." }),
	}),
});

const columnHelper = createMRTColumnHelper<Entry>();
const defaultOptions = createDefaultTableOptions<Entry>();

const serverCell = (
	search: Parameters<typeof setColumnFilter>[0],
	{ row, cell }: CellProps<number> & RowProps<Entry>,
) => (
	<Tooltip title={row.original.serverName}>
		<TextLink
			to={"/admin/anticheat"}
			search={setColumnFilter(search, "serverId", [cell.getValue()])}
			sx={{ color: stringToColour(row.original.serverName ?? "") }}
		>
			{row.original.serverName}
		</TextLink>
	</Tooltip>
);

const steamIdCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<Entry>) => (
	<FilteredPlayerCell
		to={"/admin/anticheat"}
		filterId={"steamId"}
		steamId={row.original.steamId}
		personaName={row.original.personaName}
		avatarHash={row.original.avatarHash}
		label={!emptyOrNullString(row.original.personaName) ? row.original.personaName : row.original.steamId}
		search={search}
	/>
);

const createdCell = ({ cell }: CellProps<Timestamp | undefined>) => renderTimestamp(cell.getValue());

const detectionCell = (search: Parameters<typeof setColumnFilter>[0], { cell }: CellProps<Detection>) => (
	<TextLink to={"/admin/anticheat"} search={setColumnFilter(search, "detection", [cell.getValue()])}>
		{detectionString(cell.getValue())}
	</TextLink>
);

const summaryCell = ({ renderedCellValue }: { renderedCellValue: ReactNode }) => (
	<TableCellString>{renderedCellValue}</TableCellString>
);

function AdminAnticheat() {
	const search = Route.useSearch();
	const navigate = useNavigate();

	const { data: serverList, isLoading: isLoadingServers } = useQuery(servers);

	const { data, isLoading, isError } = useQuery(query, {}, { enabled: !isLoadingServers });

	const columns = useMemo(
		() => [
			columnHelper.accessor("anticheatId", {
				header: "ID",
				enableSorting: false,
				enableColumnFilter: false,
				grow: false,
			}),
			columnHelper.accessor("serverId", {
				enableSorting: false,
				grow: false,
				enableColumnFilter: true,
				filterVariant: "multi-select",
				filterSelectOptions: serverSelectOptions(serverList?.servers),
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.serverId);
				},
				header: "Server",
				Cell: serverCell.bind(undefined, search),
			}),
			columnHelper.accessor("steamId", {
				header: "Name",
				enableHiding: false,
				grow: true,
				Cell: steamIdCell.bind(undefined, search),
			}),
			columnHelper.accessor("personaName", {
				enableHiding: true,
				grow: false,
				header: "Personaname",
			}),
			columnHelper.accessor("createdOn", {
				header: "Created",
				grow: false,
				Cell: createdCell,
			}),
			columnHelper.accessor("demoId", {
				header: "Demo",
				grow: false,
			}),
			columnHelper.accessor("detection", {
				header: "Detection",
				enableColumnFilter: true,
				filterVariant: "multi-select",
				filterSelectOptions: enumValues(Detection).map((server) => ({
					label: detectionString(server),
					value: server,
				})),
				grow: false,
				Cell: detectionCell.bind(undefined, search),
			}),
			columnHelper.accessor("triggered", {
				header: "Count",
				filterVariant: "range-slider",
				grow: false,
			}),
			columnHelper.accessor("summary", {
				header: "Summary",
				grow: true,
				Cell: summaryCell,
			}),
		],
		[search, serverList?.servers],
	);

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
	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.entries ?? [],
		enableFilters: true,
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		state: {
			isLoading,
			showAlertBanner: isError,
			pagination: search.pagination,
			sorting: search.sorting,
			columnFilters: search.columnFilters,
		},
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				anticheatId: false,
				serverId: true,
				name: true,
				personaname: false,
				targetId: false,
				steamId: true,
				demoId: false,
				reason: true,
				reasonText: true,
				createdOn: false,
			},
		},
	});

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<SortableTable table={table} title={"Anti-Cheat Log Entries"} />
			</Grid>
		</Grid>
	);
}
