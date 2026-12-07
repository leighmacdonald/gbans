import { createConnectQueryKey, useQuery, useTransport } from "@connectrpc/connect-query";
import NiceModal from "@ebay/nice-modal-react";
import AddIcon from "@mui/icons-material/Add";
import EditIcon from "@mui/icons-material/Edit";
import ListIcon from "@mui/icons-material/List";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, stripSearchParams, useNavigate } from "@tanstack/react-router";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import { useCallback, useMemo } from "react";
import z from "zod/v4";
import { IconButtonLink } from "../component/IconButtonLink.tsx";
import { ServerEditorModal } from "../component/modal/ServerEditorModal.tsx";
import { RowActionContainer } from "../component/RowActionContainer.tsx";
import { BoolCell } from "../component/table/BoolCell.tsx";
import {
	createDefaultTableOptions,
	makeRowActionsDefOptions,
	makeSchemaDefaults,
	makeSchemaState,
	type OnChangeFn,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { TableCellStringHidden } from "../component/table/TableCellStringHidden.tsx";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import type { Server } from "../rpc/servers/v1/servers_pb.ts";
import { serversAdmin } from "../rpc/servers/v1/servers-ServersService_connectquery.ts";
import { buckets } from "../rpc/stats/v1/stats-StatsService_connectquery.ts";
import { stringToColour } from "../util/colours.ts";
import { renderTimestamp } from "../util/time.ts";

const columnHelper = createMRTColumnHelper<Server>();
const defaultOptions = createDefaultTableOptions<Server>();
const defaultValues = {
	...makeSchemaDefaults({ defaultColumn: "shortName", defaultDesc: false, pageSize: 50 }),
	showDisabled: false,
};
const validateSearch = z
	.object({
		showDisabled: z.boolean().optional().default(false),
	})
	.extend(makeSchemaState("shortName", false, 50).shape);

export const Route = createFileRoute("/_admin/admin/servers")({
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	head: ({ match }) => {
		return {
			meta: match.context.meta({ title: "Edit Servers", description: "Manage game servers." }),
		};
	},
	component: AdminServers,
});

function AdminServers() {
	const { sendFlash } = useUserFlashCtx();
	const queryClient = useQueryClient();
	const transport = useTransport();
	const search = Route.useSearch();
	const navigate = useNavigate();
	const { data: dataBuckets, isLoading: isLoadingBuckets } = useQuery(buckets);

	const { data, isLoading, isError } = useQuery(serversAdmin);

	// connect-query keys are structured (service, method, transport, input), so
	// invalidating with a plain string never refreshes this list.
	const refreshServers = useCallback(() => {
		void queryClient.invalidateQueries({
			queryKey: createConnectQueryKey({
				schema: serversAdmin,
				input: {},
				cardinality: "finite",
				transport,
			}),
		});
	}, [queryClient, transport]);

	const visibleServers = useMemo(
		() => (data?.servers ?? []).filter((server) => search.showDisabled || server.isEnabled),
		[data, search.showDisabled],
	);

	const onCreate = useCallback(async () => {
		try {
			await NiceModal.show(ServerEditorModal, {});
			refreshServers();
			sendFlash("success", "Server created successfully");
		} catch (e) {
			sendFlash("error", `Failed to create new server: ${e}`);
		}
	}, [sendFlash, refreshServers]);

	const onEdit = useCallback(
		async (server: Server) => {
			try {
				await NiceModal.show(ServerEditorModal, { server });
				refreshServers();
				sendFlash("success", "Server edited successfully");
			} catch (e) {
				sendFlash("error", `Failed to edit server: ${e}`);
			}
		},
		[sendFlash, refreshServers],
	);

	const columns = useMemo(() => {
		return [
			columnHelper.accessor("serverId", {
				header: "ID",
				grow: false,
			}),

			columnHelper.accessor("shortName", {
				grow: false,
				size: 60,
				meta: {
					tooltip: "Short unique server identifier",
				},
				header: "Name",
				Cell: ({ cell, row }) => (
					<Typography sx={{ color: stringToColour(row.original.shortName) }}>{cell.getValue()}</Typography>
				),
			}),

			columnHelper.accessor("name", {
				header: "Name Long",
				grow: true,
				size: 400,
				meta: {
					tooltip: "Full name of the server, AKA srcds hostname",
				},
				Cell: ({ cell, row }) => (
					<Typography sx={{ color: stringToColour(row.original.shortName) }}>{cell.getValue()}</Typography>
				),
			}),

			columnHelper.accessor("address", {
				header: "Address",
				grow: false,
				meta: {
					tooltip: "IP or DNS/Hostname of the server",
				},
			}),

			columnHelper.accessor("addressInternal", {
				header: "Internal Addr",
				grow: false,
				meta: {
					tooltip: "Internal IP or DNS/Hostname",
				},
			}),

			columnHelper.accessor("port", {
				header: "Port",
				grow: false,
				size: 60,
			}),

			columnHelper.accessor("rcon", {
				header: "RCON",
				meta: {
					tooltip: "Standard RCON password",
				},
				grow: false,
				Cell: ({ cell }) => <TableCellStringHidden>{cell.getValue() as string}</TableCellStringHidden>,
			}),

			columnHelper.accessor("password", {
				meta: {
					tooltip: "A password that the server uses to authenticate with the central gbans server",
				},
				header: "Auth Key",
				grow: false,
				Cell: ({ cell }) => <TableCellStringHidden>{cell.getValue() as string}</TableCellStringHidden>,
			}),

			columnHelper.accessor("region", {
				header: "Region",
				grow: false,
			}),

			columnHelper.display({
				id: "latLong",
				header: "Lat / Long",
				meta: {
					tooltip: "Geographic coordinates used for map placement and distance sorting",
				},
				grow: false,
				Cell: ({ row }) => (
					<Typography variant={"body2"}>
						{row.original.latLong?.latitude ?? 0}, {row.original.latLong?.longitude ?? 0}
					</Typography>
				),
			}),

			columnHelper.accessor("tokenCreatedOn", {
				meta: {
					tooltip: "Last time the server authenticated itself",
				},
				header: "Last Auth",
				grow: false,
				Cell: ({ cell }) => renderTimestamp(cell.getValue()),
			}),

			columnHelper.accessor("enableStats", {
				meta: {
					tooltip: "Stat Tracking Enabled",
				},
				filterVariant: "checkbox",
				header: "Stats",
				size: 50,
				grow: false,
				Cell: ({ cell }) => <BoolCell enabled={cell.getValue() as boolean} />,
			}),
			columnHelper.accessor("enableSpeedruns", {
				meta: {
					tooltip: "Speedrun Recording Enabled",
				},
				filterVariant: "checkbox",
				header: "Speedruns",
				size: 50,
				grow: false,
				Cell: ({ cell }) => <BoolCell enabled={cell.getValue() as boolean} />,
			}),
			columnHelper.accessor("statsBucketId", {
				meta: {
					tooltip: "Stat Bucket",
				},
				header: "Stat Bucket",
				grow: false,
				Cell: ({ cell }) => {
					const bucketName =
						dataBuckets?.buckets.find((bucket) => bucket.statsBucketId === cell.getValue())?.bucketName ??
						"";
					return (
						<Typography variant="body2" color={stringToColour(bucketName)}>
							{bucketName}
						</Typography>
					);
				},
			}),

			columnHelper.accessor("isEnabled", {
				filterVariant: "checkbox",
				meta: {
					tooltip: "Enabled",
				},
				header: "Enabled",
				grow: false,
				Cell: ({ cell }) => <BoolCell enabled={cell.getValue() as boolean} />,
			}),
		];
	}, [dataBuckets]);

	const setSorting: OnChangeFn<MRT_SortingState> = useCallback(
		async (updater) => {
			await navigate({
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
		async (updater) => {
			await navigate({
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
		async (updater) => {
			await navigate({
				to: Route.fullPath,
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
		[search, navigate],
	);
	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: visibleServers,
		enableFilters: true,
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		state: {
			isLoading: isLoading || isLoadingBuckets,
			showAlertBanner: isError,
			columnFilters: search.columnFilters,
			sorting: search.sorting,
			pagination: search.pagination,
		},
		initialState: {
			columnFilters: defaultValues.columnFilters,
			pagination: defaultValues.pagination,
			sorting: defaultValues.sorting,
			columnVisibility: {
				serverId: false,
				shortName: true,
				password: false,
				region: false,
				addressInternal: false,
				rcon: false,
				tokeCreatedOn: false,
				enableStats: false,
				enableSpeedruns: false,
				statsBucketId: true,
				isEnabled: true,
				tokenCreatedOn: false,
			},
		},
		enableRowActions: true,
		displayColumnDefOptions: makeRowActionsDefOptions(2),
		renderRowActions: ({ row }) => (
			<RowActionContainer>
				<IconButton
					key="edit"
					color={"warning"}
					onClick={async () => {
						await onEdit(row.original);
					}}
				>
					<Tooltip title={"Edit Server"}>
						<EditIcon />
					</Tooltip>
				</IconButton>
				<IconButtonLink
					to={"/admin/serverlogs"}
					search={{ serverIds: [row.original.serverId] }}
					key="logs"
					color={"warning"}
				>
					<Tooltip title={"Server Logs"}>
						<ListIcon />
					</Tooltip>
				</IconButtonLink>
			</RowActionContainer>
		),
	});

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<SortableTable
					table={table}
					title={"Servers"}
					buttons={[
						<IconButton key="create" onClick={onCreate} sx={{ color: "primary.contrastText" }}>
							<AddIcon />
						</IconButton>,
						<Tooltip
							arrow
							key="show-disabled"
							title={search.showDisabled ? "Hide Disabled Servers" : "Show Disabled Servers"}
							onClick={async () => {
								await navigate({
									to: Route.fullPath,
									search: { ...search, showDisabled: !search.showDisabled },
								});
							}}
						>
							<IconButton sx={{ color: search.showDisabled ? "warning" : "primary.contrastText" }}>
								<VisibilityOffIcon />
							</IconButton>
						</Tooltip>,
					]}
				/>
			</Grid>
		</Grid>
	);
}
