import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { useSuspenseQuery } from "@connectrpc/connect-query";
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
import { renderTableError } from "../error.tsx";
import { BanReason } from "../rpc/ban/v1/ban_pb.ts";
import { ReportStatus, type ReportWithAuthor } from "../rpc/ban/v1/report_pb.ts";
import { reports } from "../rpc/ban/v1/report-ReportService_connectquery.ts";
import { enumValues } from "../util/lists.ts";
import { toTitleCase } from "../util/strings.ts";
import { renderTimestamp } from "../util/time.ts";

const columnHelper = createMRTColumnHelper<ReportWithAuthor>();
const defaultOptions = createDefaultTableOptions<ReportWithAuthor>();

const reportIdCell = ({ cell }: CellProps<number>) => (
	<TextLink color={"primary"} to={`/report/$reportId`} params={{ reportId: String(cell.getValue()) }}>
		#{cell.getValue()}
	</TextLink>
);

const reportStatusCell = (search: Parameters<typeof setColumnFilter>[0], { cell }: CellProps<ReportStatus>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "reportStatus", [cell.getValue()])}>
		{toTitleCase(ReportStatus[cell.getValue()])}
	</TextLink>
);

const reporterCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<ReportWithAuthor>) => (
	<FilteredPlayerCell
		to={Route.fullPath}
		filterId={"sourceId"}
		filterValue={row.original.author?.steamId}
		steamId={row.original.author?.steamId ?? ""}
		personaName={row.original.author?.name}
		avatarHash={String(row.original.author?.avatarHash)}
		label={row.original.author?.name ?? row.original.author?.steamId}
		search={search}
	/>
);

const subjectCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<ReportWithAuthor>) => (
	<FilteredPlayerCell
		to={Route.fullPath}
		filterId={"report.targetId"}
		filterValue={row.original.subject?.steamId}
		steamId={row.original.subject?.steamId ?? ""}
		personaName={row.original.subject?.name}
		avatarHash={String(row.original.subject?.avatarHash)}
		label={row.original.subject?.name ?? row.original.subject?.steamId}
		search={search}
	/>
);

const reasonCell = (search: Parameters<typeof setColumnFilter>[0], { cell }: CellProps<BanReason>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "reason", [cell.getValue()])}>
		{toTitleCase(BanReason[cell.getValue()])}
	</TextLink>
);

const reasonTextCell = ({ cell }: CellProps<string>) => <Typography>{cell.getValue()}</Typography>;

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
const defaultValues = makeSchemaDefaults({ defaultColumn: "report.reportId" });
const validateSearch = makeSchemaState("report.reportId");

export const Route = createFileRoute("/_mod/admin/reports")({
	component: AdminReports,
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Reports", description: "Manage player reports." }),
	}),
});

function AdminReports() {
	const navigate = useNavigate();
	const search = Route.useSearch();
	const { data, isLoading, isError, error } = useSuspenseQuery(reports);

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
	const columns = useMemo(() => {
		return [
			columnHelper.accessor("report.reportId", {
				header: "ID",
				grow: false,
				Cell: reportIdCell,
			}),
			columnHelper.accessor("report.reportStatus", {
				header: "Status",
				grow: false,
				filterVariant: "multi-select",
				filterSelectOptions: enumValues(ReportStatus).map((status) => ({
					label: toTitleCase(ReportStatus[status]),
					value: status,
				})),
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.report?.reportStatus);
				},
				Cell: reportStatusCell.bind(undefined, search),
			}),
			columnHelper.accessor("report.sourceId", {
				header: "Reporter",
				grow: true,
				enableColumnFilter: true,
				filterFn: (row, _, filterValue) => {
					const query = filterValue.toLowerCase();
					if (query === "") {
						return true;
					}
					if (
						row.original.author?.steamId.toString().includes(query) ||
						row.original.author?.steamId.toString() === query
					) {
						return true;
					}

					return false;
				},
				Cell: reporterCell.bind(undefined, search),
			}),
			columnHelper.accessor("report.targetId", {
				header: "Subject",
				grow: true,
				enableColumnFilter: true,
				filterFn: (row, _, filterValue) => {
					const query = filterValue.toLowerCase();
					if (query === "") {
						return true;
					}
					const value = row.original.subject?.steamId.toString().toLowerCase();
					if (value?.includes(query)) {
						return true;
					}
					if (
						row.original.report?.targetId.toString().includes(query) ||
						row.original.report?.targetId.toString() === query
					) {
						return true;
					}

					return false;
				},
				Cell: subjectCell.bind(undefined, search),
			}),
			columnHelper.accessor("report.reason", {
				filterSelectOptions: enumValues(BanReason).map((reason) => ({
					label: toTitleCase(BanReason[reason]),
					value: reason,
				})),
				filterVariant: "multi-select",
				header: "Reason",
				grow: false,
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.report?.reason);
				},
				Cell: reasonCell.bind(undefined, search),
			}),
			columnHelper.accessor("report.reasonText", {
				filterVariant: "text",
				grow: false,
				header: "Custom Reason",
				Cell: reasonTextCell,
			}),
			columnHelper.accessor("report.createdOn", {
				header: "Created",
				grow: false,
				filterVariant: "date",
				Cell: createdCell,
			}),
			columnHelper.accessor("report.updatedOn", {
				header: "Updated",
				grow: false,
				filterVariant: "date",
				Cell: updatedCell,
			}),
		];
	}, [search]);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data.reports,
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
		muiToolbarAlertBannerProps: renderTableError(error),
		enableFilters: true,
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				"report.sourceId": false,
				"report.targetId": true,
				reason: true,
				reasonText: false,
				createdOn: false,
				reportStatus: true,
				updatedOn: true,
				reportId: true,
			},
		},
	});

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<SortableTable table={table} title={"User Reports"} />
			</Grid>
		</Grid>
	);
}
