import { create } from "@bufbuild/protobuf";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import CloudDownload from "@mui/icons-material/CloudDownload";
import FlagIcon from "@mui/icons-material/Flag";
import MilitaryTechIcon from "@mui/icons-material/MilitaryTech";
import RefreshIcon from "@mui/icons-material/Refresh";
import ReportIcon from "@mui/icons-material/Report";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/system";
import { keepPreviousData } from "@tanstack/react-query";
import { createFileRoute, stripSearchParams, useNavigate } from "@tanstack/react-router";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import { type ReactNode, useCallback, useMemo } from "react";
import z from "zod/v4";
import { IconButtonLink } from "../component/IconButtonLink.tsx";
import { PersonCell } from "../component/PersonCell.tsx";
import RouterLink from "../component/RouterLink.tsx";
import { RowActionContainer } from "../component/RowActionContainer.tsx";
import { TextLink } from "../component/TextLink.tsx";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import {
	createDefaultTableOptions,
	dateTimeColumnSize,
	filterValueNumber,
	filterValueString,
	makeRowActionsDefOptions,
	makeSchemaDefaults,
	makeSchemaState,
	type OnChangeFn,
	setColumnFilter,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { renderTableError } from "../error.tsx";
import { useAuth } from "../hooks/useAuth.ts";
import { type Message, QueryRequestSchema } from "../rpc/chat/v1/chat_pb.ts";
import { query } from "../rpc/chat/v1/chat-ChatService_connectquery.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import type { SafeServer } from "../rpc/servers/v1/servers_pb.ts";
import { servers } from "../rpc/servers/v1/servers-ServersService_connectquery.ts";
import { stringToColour } from "../util/colours.ts";
import { ensureFeatureEnabled } from "../util/features.ts";
import { serverSelectOptions, sortServers } from "../util/servers.ts";
import { renderTimestamp } from "../util/time.ts";
import { emptyOrNullString } from "../util/types.ts";

const defaultValues = {
	...makeSchemaDefaults({ defaultColumn: "createdOn", defaultDesc: true, pageSize: 50 }),
	flaggedOnly: false,
};
const validateSearch = z
	.object({
		flaggedOnly: z.boolean().optional().default(false),
	})
	.extend(makeSchemaState("createdOn").shape);

export const Route = createFileRoute("/_auth/chatlogs")({
	component: ChatLogs,
	beforeLoad: ({ context }) => {
		ensureFeatureEnabled(context.appInfo.chatlogsEnabled);
	},
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Chat Logs", description: "Browse in-game chat logs." }),
	}),
});

const columnHelper = createMRTColumnHelper<Message>();
const defaultOptions = createDefaultTableOptions<Message>();

const createdCell = ({ cell }: CellProps<Timestamp>) => renderTimestamp(cell.getValue());

const serverIdCell = (
	search: z.infer<typeof validateSearch>,
	serversSorted: SafeServer[],
	{ row, cell }: CellProps<number> & RowProps<Message>,
) => (
	<Tooltip title={row.original.serverName}>
		<TextLink
			to={"/chatlogs"}
			search={setColumnFilter(search, "serverId", [cell.getValue()])}
			sx={{ color: stringToColour(row.original.serverName ?? "") }}
		>
			{serversSorted.find((s) => s.serverId === cell.getValue())?.serverName ?? ""}
		</TextLink>
	</Tooltip>
);

const ChatSteamIdCell = ({
	search,
	row,
}: {
	search: z.infer<typeof validateSearch>;
	row: RowProps<Message>["row"];
}) => {
	const theme = useTheme();
	return (
		<PersonCell
			steamId={row.original.steamId}
			avatarHash={row.original.avatarHash}
			personaName={row.original.personaName}
		>
			<RouterLink
				style={{ color: theme.palette.primary.light }}
				to={Route.fullPath}
				search={setColumnFilter(search, "steamId", row.original.steamId)}
			>
				{row.original.personaName ?? row.original.steamId}
			</RouterLink>
		</PersonCell>
	);
};

const chatSteamIdCell = (search: z.infer<typeof validateSearch>, { row }: RowProps<Message>) => (
	<ChatSteamIdCell search={search} row={row} />
);

const bodyCell = ({ row, renderedCellValue }: RowProps<Message> & { renderedCellValue: ReactNode }) => (
	<Typography variant={"body1"} color={row.original.autoFilterFlagged > 0 ? "error" : "inherit"}>
		{renderedCellValue}
	</Typography>
);

function ChatLogs() {
	const { appInfo } = Route.useRouteContext();
	const search = Route.useSearch();
	const { data: serverList, isLoading: isLoadingServers } = useQuery(servers);
	const navigate = useNavigate();
	const { hasPermission } = useAuth();
	const serversSorted = useMemo(() => {
		return sortServers(serverList?.servers);
	}, [serverList]);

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
			columnHelper.accessor("serverId", {
				header: "Server",
				grow: false,
				size: 100,
				enableSorting: false,
				filterVariant: "multi-select",
				filterSelectOptions: serverSelectOptions(serversSorted),
				Cell: serverIdCell.bind(undefined, search, serversSorted),
			}),

			columnHelper.accessor("createdOn", {
				header: "Created",
				enableColumnFilter: false,
				enableSorting: false,
				grow: false,
				size: dateTimeColumnSize,
				Cell: createdCell,
			}),

			columnHelper.accessor("demoId", {
				header: "Demo ID",
				enableColumnFilter: false,
				grow: false,
			}),

			columnHelper.accessor("demoTick", {
				header: "Demo Tick",
				enableColumnFilter: false,
				grow: false,
			}),

			columnHelper.accessor("steamId", {
				header: "SteamID",
				grow: true,
				size: 120,
				enableSorting: false,
				enableColumnFilter: true,
				filterFn: (row, _, filterValue) => {
					const query = filterValue.toLowerCase();
					if (query === "") {
						return true;
					}
					const value = row.original.steamId.toString();
					if (value.includes(query)) {
						return true;
					}
					return value.includes(query) || row.original.steamId === query;
				},
				Cell: chatSteamIdCell.bind(undefined, search),
			}),

			columnHelper.accessor("body", {
				header: "Message",
				grow: true,
				enableSorting: false,
				enableColumnFilter: true,
				Cell: bodyCell,
			}),
		];
	}, [search, serversSorted]);

	const opts = useMemo(() => {
		const sort = search.sorting?.find((sort) => sort);

		const o = create(QueryRequestSchema, {
			filter: {
				limit: String(search.pagination?.pageSize ?? 25),
				desc: sort ? sort.desc : true,
				offset: String(search.pagination ? search.pagination.pageIndex * search.pagination.pageSize : 0),
				orderBy: sort ? sort.id : "createdOn",
			},
		});

		const serverId = filterValueNumber("serverId", search.columnFilters);
		if (serverId) {
			o.serverIds = [serverId];
		}
		try {
			const steamId = filterValueString("steamId", search.columnFilters);
			if (!emptyOrNullString(steamId)) {
				o.steamId = steamId;
			}
		} catch {}
		o.flaggedOnly = search.flaggedOnly ?? undefined;
		const query = filterValueString("body", search.columnFilters);
		if (query) {
			o.query = query;
		}

		return o;
	}, [search]);

	const { data, isLoading, isError, isRefetching, refetch, error } = useQuery(query, opts, {
		placeholderData: keepPreviousData,
		retry: false,
	});

	const rowCount = useMemo(() => {
		const offset = (search.pagination?.pageIndex ?? 0) + 1;
		const rows = search.pagination?.pageSize ?? 25;
		return offset * rows + 1;
	}, [search]);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data ? data.messages : [],
		rowCount,
		enableFilters: true,
		enableRowActions: true,
		autoResetPageIndex: false,
		displayColumnDefOptions: makeRowActionsDefOptions(
			[appInfo.statsEnabled, appInfo.demosEnabled, appInfo.reportsEnabled].filter((e) => e).length,
		),
		state: {
			columnFilters: search.columnFilters,
			isLoading: isLoading || isRefetching,
			pagination: search.pagination,
			showAlertBanner: isError,
			showProgressBars: isRefetching,
			sorting: search.sorting,
		},
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				serverId: true,
				sourceId: true,
				body: true,
				createdOn: true,
				demoTick: false,
				demoId: false,
			},
		},
		manualFiltering: true,
		manualPagination: true,
		manualSorting: true,
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		muiToolbarAlertBannerProps: renderTableError(error),
		muiPaginationProps: {
			showLastButton: false,
		},
		renderRowActions: ({ row }) => (
			<RowActionContainer>
				<Tooltip title={"Create Report"} key={`report-${row.original.personMessageId}`}>
					<IconButtonLink
						color={"error"}
						disabled={row.original.autoFilterFlagged > 0}
						to={"/report"}
						search={{
							personMessageId: row.original.personMessageId,
							demoId: row.original.demoId,
							demoTick: row.original.demoTick,
							steamId: row.original.steamId,
						}}
					>
						<ReportIcon />
					</IconButtonLink>
				</Tooltip>
				{!emptyOrNullString(row.original.matchId) && hasPermission(Permission.STATS_READ) && (
					<Tooltip title={"Match Results"} key={1}>
						<IconButtonLink
							color={"success"}
							disabled={row.original.autoFilterFlagged > 0}
							to={"/match/$matchId"}
							params={{
								matchId: row.original.matchId,
							}}
						>
							<MilitaryTechIcon />
						</IconButtonLink>
					</Tooltip>
				)}
				{row.original.assetId && (
					<Tooltip title={"Download Demo"} key={2}>
						<IconButton
							component={Link}
							key={"dl-link"}
							color={"warning"}
							href={`/asset/${row.original.assetId}`}
							disabled={row.original.autoFilterFlagged > 0}
						>
							<CloudDownload />
						</IconButton>
					</Tooltip>
				)}
			</RowActionContainer>
		),
	});

	if (isLoadingServers) {
		return;
	}

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<SortableTable
					unknownRowCount={true}
					table={table}
					title={"Chat Logs"}
					buttons={[
						<Tooltip arrow title="Refresh Data" key="refresh">
							<IconButton onClick={() => refetch()} sx={{ color: "primary.contrastText" }}>
								<RefreshIcon />
							</IconButton>
						</Tooltip>,
						<Tooltip
							arrow
							title="Flagged Only"
							key="flagged"
							onClick={async () => {
								await navigate({
									to: Route.fullPath,
									search: {
										...search,
										flaggedOnly: !search.flaggedOnly,
									},
								});
							}}
						>
							<IconButton sx={{ color: search.flaggedOnly ? "error" : "primary.contrastText" }}>
								<FlagIcon />
							</IconButton>
						</Tooltip>,
					]}
				/>
			</Grid>
		</Grid>
	);
}
