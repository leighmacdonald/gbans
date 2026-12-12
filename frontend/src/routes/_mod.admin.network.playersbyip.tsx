import DnsIcon from "@mui/icons-material/Dns";
import Grid from "@mui/material/Grid";
import { createFileRoute, stripSearchParams, useNavigate } from "@tanstack/react-router";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import { useCallback, useMemo } from "react";
import { CircleMarker, MapContainer, Marker, Popup, TileLayer } from "react-leaflet";
import { TextLink } from "../component/TextLink.tsx";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import {
	createDefaultTableOptions,
	makeSchemaDefaults,
	makeSchemaState,
	type OnChangeFn,
	setColumnFilter,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { renderTimestamp } from "../util/time.ts";
import "leaflet/dist/leaflet.css";
import { useQuery } from "@connectrpc/connect-query";
import Paper from "@mui/material/Paper";
import { useTheme } from "@mui/material/styles";
import Tooltip from "@mui/material/Tooltip";
import L from "leaflet";
import * as markerIcon from "leaflet/dist/images/marker-icon.png";
import * as markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import * as markerShadow from "leaflet/dist/images/marker-shadow.png";
import { IconButtonLink } from "../component/IconButtonLink.tsx";
import { IpCell } from "../component/IpCell.tsx";
import { RowActionContainer } from "../component/RowActionContainer.tsx";
import { renderTableError } from "../error.tsx";
import type { PersonConnection } from "../rpc/network/v1/network_pb.ts";
import { queryConnections } from "../rpc/network/v1/network-NetworkService_connectquery.ts";
import { servers } from "../rpc/servers/v1/servers-ServersService_connectquery.ts";
import { stringToColour } from "../util/colours.ts";
import { serverSelectOptions } from "../util/servers.ts";

// Workaround for leaflet not loading icons properly in react
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
	iconRetinaUrl: markerIcon2x.default,
	iconUrl: markerIcon.default,
	shadowUrl: markerShadow.default,
});

const columnHelper = createMRTColumnHelper<PersonConnection>();
const defaultOptions = createDefaultTableOptions<PersonConnection>();

type IpSearch = Parameters<typeof setColumnFilter>[0];

const serverCell = (search: IpSearch, { row, cell }: CellProps<number> & RowProps<PersonConnection>) => (
	<Tooltip title={row.original.serverId}>
		<TextLink
			to={"/admin/network/playersbyip"}
			search={setColumnFilter(search, "serverId", [cell.getValue()])}
			sx={{ color: stringToColour(row.original.serverNameShort ?? "") }}
		>
			{row.original.serverNameShort}
		</TextLink>
	</Tooltip>
);

const createdCell = ({ cell }: CellProps<Timestamp | undefined>) => renderTimestamp(cell.getValue());

const SteamIdCell = ({ search, cell }: { search: IpSearch; cell: CellProps<string>["cell"] }) => {
	const theme = useTheme();
	return (
		<TextLink
			color={theme.palette.mode === "dark" ? theme.palette.primary.light : theme.palette.primary.dark}
			to={"/admin/network/playersbyip"}
			search={setColumnFilter(search, "steamId", cell.getValue())}
		>
			{cell.getValue()}
		</TextLink>
	);
};

const steamIdCell = (search: IpSearch, { cell }: CellProps<string>) => <SteamIdCell search={search} cell={cell} />;

const ipCell = (search: IpSearch, { cell, row }: CellProps<string> & RowProps<PersonConnection>) => (
	<IpCell ipAddr={cell.getValue()} countryCode={row.original.countryCode}>
		<TextLink to={"/admin/network/playersbyip"} search={setColumnFilter(search, "ipAddr", [cell.getValue()])}>
			{cell.getValue()}
		</TextLink>
	</IpCell>
);

const asNumCell = (search: IpSearch, { cell }: CellProps<number>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "asNum", cell.getValue())}>
		{cell.getValue()}
	</TextLink>
);

const asNameCell = (search: IpSearch, { cell }: CellProps<string>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "asName", cell.getValue())}>
		{cell.getValue()}
	</TextLink>
);

const countryCodeCell = (search: IpSearch, { cell }: CellProps<string>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "countryCode", cell.getValue())}>
		{cell.getValue()}
	</TextLink>
);

const cityNameCell = (search: IpSearch, { cell }: CellProps<string>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "cityName", cell.getValue())}>
		{cell.getValue()}
	</TextLink>
);

const locationCell = ({ row }: RowProps<PersonConnection>) =>
	`${row.original.location?.latitude} / ${row.original.location?.longitude}`;
const defaultValues = makeSchemaDefaults({ defaultColumn: "personConnectionId" });
const validateSearch = makeSchemaState("personConnectionId");

export const Route = createFileRoute("/_mod/admin/network/playersbyip")({
	component: AdminNetworkPlayersByCIDR,
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Players By IP", description: "Find players by IP address." }),
	}),
});

function AdminNetworkPlayersByCIDR() {
	const { data: serversList } = useQuery(servers);
	const search = Route.useSearch();
	const navigate = useNavigate();

	const { data, isLoading, isError, isRefetching, error } = useQuery(queryConnections, {});
	// {
	// 	queryKey: ["playersByIP", { search }],
	// 	queryFn: async ({ signal }) => {
	// 		const server_id = filterValue<PersonConnection>("server_id", search.columnFilters);
	// 		const sort = search.sorting ? sortValueDefault(search.sorting, "person_connection_id") : undefined;
	//
	// 		return await apiGetConnections(
	// 			{
	// 				desc: sort ? sort.desc : true,
	// 				limit: search.pagination?.pageSize,
	// 				offset: search.pagination ? search.pagination.pageIndex * search.pagination?.pageSize : 0,
	// 				order_by: sort ? sort.id : "person_connection_id",
	// 				source_id: filterValue<PersonConnection>("steam_id", search.columnFilters),
	// 				server_id: Number(server_id) > 0 ? [Number(server_id)] : [],
	// 				cidr: filterValue<PersonConnection>("ip_addr", search.columnFilters),
	// 				as_name: filterValue<PersonConnection>("as_name", search.columnFilters),
	// 				as_num: filterValueNumber<PersonConnection>("as_num", search.columnFilters),
	// 				city_name: filterValue("city_name", search.columnFilters),
	// 				country_code: filterValue("country_code", search.columnFilters),
	// 				country_name: filterValue("country_name", search.columnFilters),
	// 			},
	// 			signal,
	// 		);
	// 	},
	// });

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
			columnHelper.accessor("serverId", {
				header: "Server",
				grow: false,
				enableSorting: false,
				filterVariant: "multi-select",
				filterSelectOptions: serverSelectOptions(serversList?.servers),
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.serverId);
				},
				Cell: serverCell.bind(undefined, search),
			}),
			columnHelper.accessor("createdOn", {
				grow: false,
				enableSorting: true,
				enableColumnFilter: false,
				filterVariant: "date-range",
				header: "Created",
				Cell: createdCell,
			}),
			columnHelper.accessor("personaName", {
				header: "Name",
				grow: false,
				enableSorting: false,
			}),
			columnHelper.accessor("steamId", {
				grow: false,
				header: "Steam ID",
				enableSorting: false,
				Cell: steamIdCell.bind(undefined, search),
			}),
			columnHelper.accessor("ipAddr", {
				grow: true,
				header: "IP",
				Cell: ipCell.bind(undefined, search),
			}),
			columnHelper.accessor("asNum", {
				id: "asNum",
				header: "AS Num",
				grow: false,
				enableSorting: false,
				Cell: asNumCell.bind(undefined, search),
			}),
			columnHelper.accessor("asName", {
				header: "AS Name",
				grow: true,
				enableSorting: false,
				Cell: asNameCell.bind(undefined, search),
			}),
			columnHelper.accessor("countryCode", {
				header: "Country",
				grow: true,
				enableSorting: false,
				Cell: countryCodeCell.bind(undefined, search),
			}),
			columnHelper.accessor("cityName", {
				header: "City Name",
				grow: true,
				enableSorting: false,
				Cell: cityNameCell.bind(undefined, search),
			}),
			columnHelper.accessor("location", {
				header: "Lat Long",
				grow: true,
				enableSorting: false,
				Cell: locationCell,
			}),
		],
		[search, serversList?.servers],
	);

	const table = useMaterialReactTable({
		...defaultOptions,
		paginationDisplayMode: "pages",
		columns,
		data: data?.connection ?? [],
		//pageCount: -1,
		//rowCount: data?.count ?? undefined,
		enableFilters: true,
		enableHiding: true,
		enableFacetedValues: true,
		enableRowVirtualization: true,
		paginateExpandedRows: true,
		state: {
			isLoading: isLoading || isRefetching,
			showAlertBanner: isError,
			showProgressBars: isRefetching,
			pagination: search.pagination,
			sorting: search.sorting,
			columnFilters: search.columnFilters,
		},
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				personConnectionId: false,
				serverId: true,
				address: true,
				createdOn: true,
				updatedOn: false,
				latLong: false,
			},
		},
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		enableRowActions: true,
		muiToolbarAlertBannerProps: renderTableError(error),
		enableCellActions: true,
		renderRowActions: ({ row }) => (
			<RowActionContainer>
				<Tooltip title={"IP Information"} key={1}>
					<IconButtonLink
						color={"info"}
						to={"/admin/network/ipInfo"}
						search={{
							ip: row.original.ipAddr,
						}}
					>
						<DnsIcon />
					</IconButtonLink>
				</Tooltip>
			</RowActionContainer>
		),
	});

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<Paper>
					<MapContainer
						center={{ lat: 51.505, lng: -0.09 }}
						zoom={3}
						scrollWheelZoom={true}
						id={"ip-map"}
						style={{ height: "500px", width: "100%" }}
						attributionControl={true}
						minZoom={3}
						worldCopyJump={true}
					>
						<TileLayer
							url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
							attribution={"© OpenStreetMap contributors "}
							detectRetina={true}
						/>
						{table.getRowModel().rows.map((row) =>
							row.getIsSelected() ? (
								<CircleMarker
									key={row.id}
									color="red"
									center={
										row.original.location
											? {
													lat: row.original.location.latitude,
													lng: row.original.location.longitude,
												}
											: { lat: 42.4338, lng: 83.9845 }
									}
								/>
							) : (
								row.original.location && (
									<Marker
										key={row.id}
										position={{
											lat: row.original.location.latitude,
											lng: row.original.location.longitude,
										}}
									>
										<Popup>
											{JSON.stringify({
												...row.original,
												steamId: row.original.steamId.toString(),
											})}
										</Popup>
									</Marker>
								)
							),
						)}
					</MapContainer>
				</Paper>
			</Grid>
			<Grid size={{ xs: 12 }}>
				<SortableTable table={table} title={"Player Connection History"} />
			</Grid>
		</Grid>
	);
}
