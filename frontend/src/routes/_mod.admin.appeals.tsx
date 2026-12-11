import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import Grid from "@mui/material/Grid";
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
import { useCallback, useMemo } from "react";
import { TextLink } from "../component/TextLink.tsx";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import { FilteredPlayerCell } from "../component/table/FilteredPlayerCell.tsx";
import {
	createDefaultTableOptions,
	makeSchemaDefaults,
	makeSchemaState,
	type OnChangeFn,
	setColumnFilter,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import type { AppealOverview } from "../rpc/ban/v1/appeal_pb.ts";
import { appeals } from "../rpc/ban/v1/appeal-AppealService_connectquery.ts";
import { AppealState, BanReason } from "../rpc/ban/v1/ban_pb.ts";
import { enumValues } from "../util/lists.ts";
import { toTitleCase } from "../util/strings.ts";
import { renderTimestamp } from "../util/time.ts";

const columnHelper = createMRTColumnHelper<AppealOverview>();
const defaultOptions = createDefaultTableOptions<AppealOverview>();

const banIdCell = ({ cell }: CellProps<bigint>) => (
	<TextLink color={"primary"} to={`/ban/$banId`} params={{ banId: String(cell.getValue()) }} marginRight={2}>
		#{cell.getValue()}
	</TextLink>
);

const appealStateCell = (search: Parameters<typeof setColumnFilter>[0], { cell }: CellProps<AppealState>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "ban.appealState", [cell.getValue()])}>
		{toTitleCase(AppealState[cell.getValue()])}
	</TextLink>
);

const sourceCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<AppealOverview>) => (
	<FilteredPlayerCell
		to={Route.fullPath}
		filterId={"ban.sourceId"}
		filterValue={row.original.ban?.sourceId ?? ""}
		steamId={String(row.original.ban?.sourceId ?? 0n)}
		personaName={row.original.sourcePersonaName}
		avatarHash={row.original.sourceAvatarHash}
		label={row.original.sourcePersonaName ?? String(row.original.ban?.sourceId)}
		search={search}
	/>
);

const targetCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<AppealOverview>) => (
	<FilteredPlayerCell
		to={Route.fullPath}
		filterId={"ban.targetId"}
		filterValue={row.original.ban?.targetId}
		steamId={String(row.original.ban?.targetId ?? 0n)}
		personaName={row.original.targetPersonaName}
		avatarHash={row.original.targetAvatarHash}
		label={row.original.targetPersonaName ?? String(row.original.ban?.targetId)}
		search={search}
	/>
);

const reasonCell = (search: Parameters<typeof setColumnFilter>[0], { cell }: CellProps<BanReason>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "ban.reason", [cell.getValue()])}>
		{toTitleCase(BanReason[cell.getValue()])}
	</TextLink>
);

const createdCell = ({ cell }: CellProps<Timestamp | undefined>) => (
	<Tooltip
		title={formatDistanceToNowStrict(timestampDate(cell.getValue() as Timestamp), {
			addSuffix: true,
		})}
	>
		<Typography>{renderTimestamp(cell.getValue())}</Typography>
	</Tooltip>
);

const updatedCell = ({ cell }: CellProps<Timestamp | undefined>) => (
	<Tooltip
		title={formatDistanceToNowStrict(timestampDate(cell.getValue() as Timestamp), {
			addSuffix: true,
		})}
	>
		<Typography>{renderTimestamp(cell.getValue())}</Typography>
	</Tooltip>
);
const defaultValues = makeSchemaDefaults({ defaultColumn: "ban.updatedOn" });
const validateSearch = makeSchemaState("ban.updatedOn");

export const Route = createFileRoute("/_mod/admin/appeals")({
	component: AdminAppeals,
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Appeals", description: "Manage player ban appeals." }),
	}),
});

function AdminAppeals() {
	const navigate = useNavigate();
	const search = Route.useSearch();
	const { data, isLoading, isError } = useQuery(appeals);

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

	const columns = useMemo(
		() => [
			columnHelper.accessor("ban.banId", {
				header: "ID",
				grow: false,
				Cell: banIdCell,
			}),
			columnHelper.accessor("ban.appealState", {
				header: "Status",
				grow: false,
				filterVariant: "multi-select",
				filterSelectOptions: enumValues(AppealState).map((reason) => ({
					label: toTitleCase(AppealState[reason]),
					value: reason,
				})),
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.ban?.appealState);
				},
				Cell: appealStateCell.bind(undefined, search),
			}),
			columnHelper.accessor("ban.sourceId", {
				header: "Author",
				grow: true,
				filterFn: (row, _, filterValue) => {
					const query = filterValue.toLowerCase();
					if (query === "") {
						return true;
					}
					if (row.original.ban?.sourceId.toString().includes(query) || row.original.ban?.sourceId === query) {
						return true;
					}

					return false;
				},
				Cell: sourceCell.bind(undefined, search),
			}),
			columnHelper.accessor("ban.targetId", {
				header: "Subject",
				enableColumnFilter: true,
				grow: true,
				filterFn: (row, _, filterValue) => {
					const query = filterValue.toLowerCase();
					if (query === "") {
						return true;
					}
					const value = row.original.targetPersonaName.toLowerCase();
					if (value.includes(query)) {
						return true;
					}

					return false;
				},
				Cell: targetCell.bind(undefined, search),
			}),
			columnHelper.accessor("ban.reason", {
				filterVariant: "multi-select",
				header: "Reason",
				size: 150,
				filterSelectOptions: enumValues(BanReason).map((reason) => ({
					label: toTitleCase(BanReason[reason]),
					value: reason,
				})),
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.ban?.reason);
				},
				Cell: reasonCell.bind(undefined, search),
			}),
			columnHelper.accessor("ban.reasonText", {
				header: "Custom",
				filterVariant: "text",
				grow: true,
			}),
			columnHelper.accessor("ban.createdOn", {
				header: "Created",
				filterVariant: "date",
				Cell: createdCell,
			}),
			columnHelper.accessor("ban.updatedOn", {
				header: "Last Active",
				enableColumnFilter: false,
				Cell: updatedCell,
			}),
		],
		[search],
	);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.appeals ?? [],
		enableFilters: true,
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		state: {
			isLoading,
			showAlertBanner: isError,
			columnFilters: search.columnFilters,
			sorting: search.sorting,
			pagination: search.pagination,
		},
		initialState: {
			...defaultOptions.initialState,
			sorting: [{ id: "ban.updatedOn", desc: false }],
			columnVisibility: {
				sourceId: false,
				targetId: true,
				reason: true,
				reasonText: true,
				createdOn: false,
				updatedOn: true,
			},
		},
	});

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<SortableTable table={table} title={"Ban Appeals"} />
			</Grid>
		</Grid>
	);
}
