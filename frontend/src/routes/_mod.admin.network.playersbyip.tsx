import DnsIcon from "@mui/icons-material/Dns";
import Grid from "@mui/material/Grid";
import { keepPreviousData } from "@tanstack/react-query";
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
	filterValue,
	filterValueNumber,
	filterValueNumberArray,
	filterValueString,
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
import Stack from "@mui/material/Stack";
import { useTheme } from "@mui/material/styles";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import L from "leaflet";
import * as markerIcon from "leaflet/dist/images/marker-icon.png";
import * as markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import * as markerShadow from "leaflet/dist/images/marker-shadow.png";
import { IconButtonLink } from "../component/IconButtonLink.tsx";
import { IpCell } from "../component/IpCell.tsx";
import { PersonCell } from "../component/PersonCell.tsx";
import RouterLink from "../component/RouterLink.tsx";
import { RowActionContainer } from "../component/RowActionContainer.tsx";
import { renderTableError } from "../error.tsx";
import type { PersonConnection } from "../rpc/network/v1/network_pb.ts";
import { queryConnections } from "../rpc/network/v1/network-NetworkService_connectquery.ts";
import { servers } from "../rpc/servers/v1/servers-ServersService_connectquery.ts";
import { stringToColour } from "../util/colours.ts";
import { serverSelectOptions } from "../util/servers.ts";
import { emptyOrNullString } from "../util/types.ts";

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

const PlayerCell = ({ search, connection }: { search: IpSearch; connection: PersonConnection }) => {
	const theme = useTheme();

	return (
		<PersonCell steamId={connection.steamId} personaName={connection.personaName}>
			<RouterLink
				style={{
					color: theme.palette.mode === "dark" ? theme.palette.primary.light : theme.palette.primary.dark,
				}}
				to={"/admin/network/playersbyip"}
				search={setColumnFilter(search, "steamId", connection.steamId)}
			>
				{emptyOrNullString(connection.personaName) ? connection.steamId : connection.personaName}
			</RouterLink>
		</PersonCell>
	);
};

const playerCell = (search: IpSearch, { row }: RowProps<PersonConnection>) => (
	<PlayerCell search={search} connection={row.original} />
);

const ipCell = (search: IpSearch, { cell, row }: CellProps<string> & RowProps<PersonConnection>) => (
	<IpCell ipAddr={cell.getValue()} countryCode={row.original.countryCode}>
		<TextLink to={"/admin/network/playersbyip"} search={setColumnFilter(search, "ipAddr", [cell.getValue()])}>
			{cell.getValue()}
		</TextLink>
	</IpCell>
);

const asCell = (search: IpSearch, { row }: RowProps<PersonConnection>) => {
	const { asName, asNum } = row.original;
	const label = (asNum > 0 ? `${asName} (AS${asNum})` : asName).trim();

	if (emptyOrNullString(label)) {
		return "-";
	}

	return (
		<TextLink to={Route.fullPath} search={setColumnFilter(search, "asNum", asNum)}>
			{label}
		</TextLink>
	);
};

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

const locationCell = ({ row }: RowProps<PersonConnection>) => {
	const location = row.original.location;
	if (!location) {
		return "-";
	}

	return `${location.latitude} / ${location.longitude}`;
};
const defaultValues = makeSchemaDefaults({ defaultColumn: "createdOn" });
const validateSearch = makeSchemaState("createdOn");

// The api expects a cidr, so a plain address filter needs the /32 suffix.
const toCidr = (value: unknown): string => {
	const raw = Array.isArray(value) ? value[0] : value;
	if (typeof raw !== "string" || raw === "") {
		return "";
	}

	return raw.includes("/") ? raw : `${raw}/32`;
};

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

	const sort = search.sorting?.find((sort) => sort);
	const pageIndex = search.pagination?.pageIndex ?? 0;
	const pageSize = search.pagination?.pageSize ?? 25;
	// Text input filters can hold non numeric values, which the api cannot encode.
	const asNum = filterValueNumber<PersonConnection>("asNum", search.columnFilters);

	const { data, isLoading, isError, isRefetching, error } = useQuery(
		queryConnections,
		{
			steamId: filterValueString<PersonConnection>("steamId", search.columnFilters),
			cidr: toCidr(filterValue<PersonConnection>("ipAddr", search.columnFilters)) || undefined,
			countryCode: filterValueString<PersonConnection>("countryCode", search.columnFilters),
			countryName: filterValueString<PersonConnection>("countryName", search.columnFilters),
			cityName: filterValueString<PersonConnection>("cityName", search.columnFilters),
			asName: filterValueString<PersonConnection>("asName", search.columnFilters),
			asNum: Number.isFinite(asNum) ? asNum : 0,
			serverId: filterValueNumberArray<PersonConnection, number>("serverId", search.columnFilters),
			filter: {
				limit: String(pageSize),
				offset: String(pageIndex * pageSize),
				orderBy: sort ? sort.id : "createdOn",
				desc: sort ? sort.desc : true,
			},
		},
		{ placeholderData: keepPreviousData },
	);

	// The api does not report a total, so always advertise one more row than the
	// current page holds. Paging then behaves like the chat log table: next is
	// always available and the last page count stays unknown.
	const rowCount = (pageIndex + 1) * pageSize + 1;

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
			columnHelper.accessor("steamId", {
				grow: false,
				header: "Player",
				enableSorting: false,
				Cell: playerCell.bind(undefined, search),
			}),
			columnHelper.accessor("ipAddr", {
				grow: true,
				header: "IP",
				Cell: ipCell.bind(undefined, search),
			}),
			columnHelper.accessor("asNum", {
				header: "AS",
				grow: true,
				enableSorting: false,
				Cell: asCell.bind(undefined, search),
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
		rowCount,
		enableFilters: true,
		enableHiding: true,
		enableFacetedValues: true,
		enableRowVirtualization: true,
		paginateExpandedRows: true,
		autoResetPageIndex: false,
		manualFiltering: true,
		manualPagination: true,
		manualSorting: true,
		muiPaginationProps: {
			showLastButton: false,
		},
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
											<Stack spacing={0.5}>
												<Typography variant={"body2"}>
													<strong>{row.original.ipAddr}</strong>
												</Typography>
												<Typography variant={"body2"}>
													{row.original.personaName} ({row.original.steamId})
												</Typography>
												<Typography variant={"body2"}>
													{row.original.serverNameShort}
												</Typography>
												<Typography variant={"body2"}>
													{renderTimestamp(row.original.createdOn)}
												</Typography>
												{(row.original.cityName || row.original.countryCode) && (
													<Typography variant={"body2"}>
														{[row.original.cityName, row.original.countryCode]
															.filter((part) => part !== "")
															.join(", ")}
													</Typography>
												)}
												{row.original.asName !== "" && (
													<Typography variant={"body2"}>
														AS{row.original.asNum} {row.original.asName}
													</Typography>
												)}
											</Stack>
										</Popup>
									</Marker>
								)
							),
						)}
					</MapContainer>
				</Paper>
			</Grid>
			<Grid size={{ xs: 12 }}>
				<SortableTable unknownRowCount={true} table={table} title={"Player Connection History"} />
			</Grid>
		</Grid>
	);
}
