/** biome-ignore-all lint/correctness/noChildrenProp: ts-form made me do it! */

import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import CloudDownload from "@mui/icons-material/CloudDownload";
import FlagIcon from "@mui/icons-material/Flag";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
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
import type z from "zod/v4";
import { IconButtonLink } from "../component/IconButtonLink.tsx";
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
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { TableCellRelativeDateField } from "../component/table/TableCellRelativeDateField.tsx";
import { useAuth } from "../hooks/useAuth.ts";
import type { Demo } from "../rpc/demo/v1/demo_pb.ts";
import { getDemos } from "../rpc/demo/v1/demo-DemoService_connectquery.ts";
import { servers } from "../rpc/servers/v1/servers-ServersService_connectquery.ts";
import { stringToColour } from "../util/colours.ts";
import { ensureFeatureEnabled } from "../util/features.ts";
import { serverSelectOptions } from "../util/servers.ts";
import { humanFileSize } from "../util/strings.ts";

const columnHelper = createMRTColumnHelper<Demo>();
const defaultOptions = createDefaultTableOptions<Demo>();
const defaultValues = makeSchemaDefaults({ defaultColumn: "createdOn" });
const validateSearch = makeSchemaState("createdOn", true);

const demoIdCell = ({ cell }: CellProps<number>) => <Typography>#{cell.getValue()}</Typography>;

const serverCell = (search: z.infer<typeof validateSearch>, { row, cell }: CellProps<number> & RowProps<Demo>) => (
	<Tooltip title={row.original.serverNameLong}>
		<TextLink
			to={"/stv"}
			search={setColumnFilter(search, "serverId", [cell.getValue()])}
			sx={{ color: stringToColour(row.original.serverNameShort) }}
		>
			{row.original.serverNameShort}
		</TextLink>
	</Tooltip>
);

const createdCell = ({ cell }: CellProps<Timestamp | undefined>) => (
	<TableCellRelativeDateField date={timestampDate(cell.getValue() as Timestamp)} suffix />
);

const mapNameCell = (search: z.infer<typeof validateSearch>, { row, cell }: CellProps<string> & RowProps<Demo>) => (
	<TextLink
		to={"/stv"}
		search={setColumnFilter(search, "mapName", cell.getValue())}
		sx={{ color: stringToColour(row.original.mapName) }}
	>
		{row.original.mapName}
	</TextLink>
);

const sizeCell = ({ cell }: CellProps<number>) => <Typography>{humanFileSize(Number(cell.getValue()))}</Typography>;

const statsCell = ({ cell }: CellProps) => (
	<Typography>{Object.keys(Object(cell.getValue())).length} Players</Typography>
);

export const Route = createFileRoute("/_auth/stv")({
	component: STV,
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	beforeLoad: ({ context }) => {
		ensureFeatureEnabled(context.appInfo.demosEnabled);
	},
	head: ({ match }) => ({
		meta: match.context.meta({
			title: "SourceTV",
			description: "Search and download SourceTV recordings.",
		}),
	}),
});

function STV() {
	const { isAuthenticated } = useAuth();
	const navigate = useNavigate();
	const search = Route.useSearch();

	const { data: serversList, isLoading: isLoadingServers } = useQuery(servers);

	const { data, isLoading, isError } = useQuery(getDemos);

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
	const columns = useMemo(() => {
		return [
			columnHelper.accessor("demoId", {
				header: "ID",
				grow: false,
				Cell: demoIdCell,
			}),
			columnHelper.accessor("serverId", {
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.serverId);
				},
				filterVariant: "multi-select",
				filterSelectOptions: serverSelectOptions(serversList?.servers),
				grow: false,
				enableSorting: true,
				enableColumnFilter: true,
				header: "Server",
				Cell: serverCell.bind(undefined, search),
			}),
			columnHelper.accessor("createdOn", {
				header: "Created",
				enableColumnFilter: false,
				enableSorting: true,
				filterVariant: "datetime",
				sortingFn: (rowA, rowB, columnId) => {
					const dateA = rowA.getValue(columnId) as Timestamp;
					const dateB = rowB.getValue(columnId) as Timestamp;
					if (!dateA) {
						return 1;
					} else if (!dateB) {
						return -1;
					}
					return Number(dateA.seconds) - Number(dateB.seconds);
				},
				grow: false,
				Cell: createdCell,
			}),
			columnHelper.accessor("mapName", {
				enableColumnFilter: true,
				header: "Map Name",
				grow: true,
				Cell: mapNameCell.bind(undefined, search),
			}),
			columnHelper.accessor("size", {
				header: "Size",
				enableColumnFilter: false,
				enableSorting: false,
				grow: false,
				Cell: sizeCell,
			}),
			columnHelper.accessor("stats", {
				header: "SteamID",
				grow: false,
				enableSorting: false,
				enableColumnFilter: true,
				filterFn: (row, _, filterValue) => {
					return filterValue === "" || Object.keys(row.original.stats).includes(filterValue);
				},
				Cell: statsCell,
			}),
		];
	}, [serversList?.servers, search]);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.demos ?? [],
		enableFilters: true,
		enableHiding: true,
		enableFacetedValues: true,
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		displayColumnDefOptions: makeRowActionsDefOptions(2),
		state: {
			isLoading: isLoading || isLoadingServers,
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
			},
		},
		enableRowActions: true,
		renderRowActions: ({ row }) => (
			<RowActionContainer>
				<IconButtonLink
					key={"report"}
					disabled={!isAuthenticated()}
					color={"error"}
					to={"/report"}
					search={{ demoId: Number(row.original.demoId) }}
				>
					<FlagIcon />
				</IconButtonLink>
				<IconButton component={Link} key={"dl-link"} color={"success"} href={`/asset/${row.original.assetId}`}>
					<CloudDownload />
				</IconButton>
			</RowActionContainer>
		),
	});
	return (
		<Grid container>
			<Grid size={{ xs: 12 }}>
				<SortableTable table={table} title={"SourceTV Recordings"} />
			</Grid>
		</Grid>
	);
}
