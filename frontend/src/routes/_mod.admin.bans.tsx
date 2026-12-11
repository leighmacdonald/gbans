/** biome-ignore-all lint/correctness/noChildrenProp: form */

import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import NiceModal from "@ebay/nice-modal-react";
import AddIcon from "@mui/icons-material/Add";
import EditIcon from "@mui/icons-material/Edit";
import UndoIcon from "@mui/icons-material/Undo";
import FormControlLabel from "@mui/material/FormControlLabel";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import Switch from "@mui/material/Switch";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, stripSearchParams, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNowStrict } from "date-fns/formatDistanceToNowStrict";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import { type ChangeEvent, useCallback, useMemo } from "react";
import z from "zod/v4";
import { BanCreateModal } from "../component/modal/BanCreateModal.tsx";
import { BanEditModal } from "../component/modal/BanEditModal.tsx";
import { UnbanModal } from "../component/modal/UnbanModal.tsx";
import { RowActionContainer } from "../component/RowActionContainer.tsx";
import { TextLink } from "../component/TextLink.tsx";
import { BoolCell } from "../component/table/BoolCell.tsx";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import { FilteredPlayerCell } from "../component/table/FilteredPlayerCell.tsx";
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
import { renderTableError } from "../error.tsx";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import { type Ban, BanReason } from "../rpc/ban/v1/ban_pb.ts";
import { query } from "../rpc/ban/v1/ban-BanService_connectquery.ts";
import { enumValues } from "../util/lists.ts";
import { toTitleCase } from "../util/strings.ts";
import { isPermanentBan } from "../util/table.ts";
import { renderTimestamp } from "../util/time.ts";
import { emptyOrNullString } from "../util/types.ts";

const columnHelper = createMRTColumnHelper<Ban>();
const defaultOptions = createDefaultTableOptions<Ban>();

const banIdCell = ({ cell }: CellProps<bigint>) => (
	<TextLink to={`/ban/$banId`} params={{ banId: String(cell.getValue()) }}>
		{`#${cell.getValue()}`}
	</TextLink>
);

const sourceCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<Ban>) => (
	<FilteredPlayerCell
		to={Route.fullPath}
		filterId={"sourceId"}
		filterValue={row.original.sourceId}
		steamId={String(row.original.sourceId)}
		personaName={row.original.sourcePersonaName}
		avatarHash={row.original.sourceAvatarHash}
		label={row.original.sourcePersonaName ?? String(row.original.sourceId)}
		search={search}
	/>
);

const targetCell = (search: Parameters<typeof setColumnFilter>[0], { row }: RowProps<Ban>) => (
	<FilteredPlayerCell
		to={Route.fullPath}
		filterId={"targetId"}
		filterValue={row.original.targetId}
		steamId={String(row.original.targetId)}
		personaName={row.original.targetPersonaName}
		avatarHash={row.original.targetAvatarHash}
		label={
			!emptyOrNullString(row.original.targetPersonaName)
				? row.original.targetPersonaName
				: String(row.original.targetId)
		}
		search={search}
	/>
);

const reasonCell = (search: Parameters<typeof setColumnFilter>[0], { cell }: CellProps<BanReason>) => (
	<TextLink to={Route.fullPath} search={setColumnFilter(search, "reason", [cell.getValue()])}>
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

const durationCell = ({ row }: RowProps<Ban>) => {
	if (typeof row.original === "undefined") {
		return "";
	}

	if (
		isPermanentBan(
			timestampDate(row.original.createdOn as Timestamp),
			timestampDate(row.original.validUntil as Timestamp),
		)
	) {
		return "Permanent";
	}

	return (
		<TableCellRelativeDateField
			date={timestampDate(row.original.createdOn as Timestamp)}
			compareDate={timestampDate(row.original.validUntil as Timestamp)}
		/>
	);
};

const boolValueCell = ({ cell }: CellProps<boolean>) => <BoolCell enabled={cell.getValue()} />;

const reportCell = ({ cell }: CellProps<bigint>) =>
	Boolean(cell.getValue()) && (
		<TextLink to={`/report/$reportId`} params={{ reportId: String(cell.getValue()) }}>
			{`#${cell.getValue()}`}
		</TextLink>
	);
const defaultValues = makeSchemaDefaults({ defaultColumn: "banId" });
const validateSearch = makeSchemaState("banId").extend({ deleted: z.boolean().default(false) });

export const Route = createFileRoute("/_mod/admin/bans")({
	component: AdminBans,
	validateSearch,
	search: {
		middlewares: [stripSearchParams({ ...defaultValues, deleted: false })],
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Bans", description: "Manage player bans." }),
	}),
});

function AdminBans() {
	const queryClient = useQueryClient();
	const search = Route.useSearch();
	const { sendFlash } = useUserFlashCtx();
	const navigate = useNavigate();

	const showDeleted = search.deleted;
	const { data, isLoading, isError, error } = useQuery(query, { deleted: showDeleted });

	const onNewBanSteam = useCallback(async () => {
		try {
			await NiceModal.show(BanCreateModal, {});
		} catch (e) {
			sendFlash("error", `Error trying to set up ban: ${e}`);
		}
	}, [sendFlash]);

	const onUnban = useCallback(
		async (ban: Ban) => {
			try {
				await NiceModal.show(UnbanModal, {
					banId: ban.banId,
					personaName: ban.targetPersonaName,
				});
				queryClient.setQueryData(
					["bans"],
					(data?.bans ?? []).filter((b) => b.banId !== ban.banId),
				);
				sendFlash("success", "Unbanned player successfully");
			} catch (e) {
				sendFlash("error", `Error trying to unban: ${e}`);
			}
		},
		[queryClient, sendFlash, data],
	);

	const onEdit = useCallback(
		async (ban: Ban) => {
			try {
				const updated = (await NiceModal.show(BanEditModal, {
					banId: ban.banId,
				})) as Ban;
				queryClient.setQueryData(
					["bans"],
					(data?.bans ?? []).map((b) => (b.banId === updated.banId ? updated : b)),
				);
			} catch (e) {
				sendFlash("error", `Error trying to edit ban: ${e}`);
			}
		},
		[queryClient, sendFlash, data],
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

	const onShowDeletedChanged = useCallback(
		(e: ChangeEvent<HTMLInputElement>) => {
			navigate({
				to: Route.fullPath,
				search: {
					...search,
					deleted: e.target.checked,
				},
			});
		},
		[search, navigate],
	);

	const columns = useMemo(
		() => [
			columnHelper.accessor("banId", {
				grow: false,
				header: "Ban ID",
				Cell: banIdCell,
			}),
			columnHelper.accessor("sourceId", {
				header: "Author",
				enableSorting: false,
				grow: false,
				filterFn: (row, _, filterValue) => {
					const query = filterValue.toLowerCase();
					if (query === "") {
						return true;
					}
					const value = row.original.sourcePersonaName.toLowerCase();
					if (value.includes(query)) {
						return true;
					}
					if (row.original.sourceId.toString().includes(query) || row.original.sourceId === query) {
						return true;
					}

					return false;
				},
				Cell: sourceCell.bind(undefined, search),
			}),
			columnHelper.accessor("targetId", {
				header: "Subject",
				grow: false,
				enableSorting: false,
				enableColumnFilter: true,
				filterFn: (row, _, filterValue) => {
					const query = filterValue.toLowerCase();
					if (query === "") {
						return true;
					}
					const value = row.original.targetPersonaName.toLowerCase();
					if (value.includes(query)) {
						return true;
					}
					if (row.original.targetId.toString().includes(query) || row.original.targetId === query) {
						return true;
					}

					return false;
				},
				Cell: targetCell.bind(undefined, search),
			}),
			columnHelper.accessor("cidr", {
				enableColumnFilter: true,
				grow: false,
				filterVariant: "text",
				header: "CIDR/IP",
			}),
			columnHelper.accessor("reason", {
				enableColumnFilter: true,
				enableSorting: false,
				grow: false,
				filterSelectOptions: enumValues(BanReason).map((reason) => ({
					label: toTitleCase(BanReason[reason]),
					value: reason,
				})),
				filterVariant: "multi-select",
				header: "Reason",
				filterFn: (row, _, filterValue) => {
					return filterValue.length === 0 || filterValue.includes(row.original.reason);
				},
				Cell: reasonCell.bind(undefined, search),
			}),
			columnHelper.accessor("createdOn", {
				header: "Created",
				filterVariant: "date-range",
				grow: false,
				Cell: createdCell,
			}),
			columnHelper.accessor("validUntil", {
				header: "Duration",
				enableColumnFilter: false,
				grow: false,
				filterVariant: "date-range",
				Cell: durationCell,
			}),
			columnHelper.accessor("evadeOk", {
				meta: {
					tooltip: "Evasion OK. Players connecting from the same ip will not be banned.",
				},
				enableColumnFilter: false,
				grow: false,
				filterVariant: "checkbox",
				header: "Evade",
				Cell: boolValueCell,
			}),
			columnHelper.accessor("deleted", {
				enableColumnFilter: false,
				grow: false,
				filterVariant: "checkbox",
				meta: { tooltip: "Deleted / Expired Bans" },
				header: "Expired",
				Cell: boolValueCell,
			}),
			columnHelper.accessor("reportId", {
				header: "Report",
				grow: false,
				meta: { tooltip: "Linked report" },
				Cell: reportCell,
			}),
		],
		[search],
	);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.bans ?? [],
		enableFilters: true,
		enableFacetedValues: true,
		onColumnFiltersChange: setColumnFilters,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		displayColumnDefOptions: makeRowActionsDefOptions(2),
		state: {
			isLoading,
			showAlertBanner: isError,
			columnFilters: search.columnFilters,
			sorting: search.sorting,
			pagination: search.pagination,
		},
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				sourceId: false,
				targetId: true,
				reason: true,
				evadeOk: false,
				deleted: false,
				validUntil: true,
				createdOn: true,
				active: false,
				reportId: true,
				cidr: false,
			},
		},
		muiToolbarAlertBannerProps: renderTableError(error),
		enableRowActions: true,
		renderRowActions: ({ row }) => (
			<RowActionContainer>
				<IconButton
					key={"edit"}
					color={"warning"}
					onClick={async () => {
						await onEdit(row.original);
					}}
				>
					<Tooltip title={"Edit Ban"}>
						<EditIcon />
					</Tooltip>
				</IconButton>
				<IconButton
					key={"remove"}
					color={"success"}
					onClick={async () => {
						await onUnban(row.original);
					}}
				>
					<Tooltip title={"Remove Ban"}>
						<UndoIcon />
					</Tooltip>
				</IconButton>
			</RowActionContainer>
		),
	});

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<SortableTable
					table={table}
					title={"Bans"}
					buttons={[
						<Tooltip title="Create new ban" key="create-new-ban">
							<IconButton
								key={`ban-steam`}
								onClick={onNewBanSteam}
								sx={{ color: "primary.contrastText" }}
							>
								<AddIcon />
							</IconButton>
						</Tooltip>,
						<Tooltip key="show-deleted" title="Include bans that have been deleted or unbanned">
							<FormControlLabel
								control={<Switch checked={showDeleted} onChange={onShowDeletedChanged} />}
								label="Deleted"
								sx={{ color: "primary.contrastText", my: 0 }}
							/>
						</Tooltip>,
					]}
				/>
			</Grid>
		</Grid>
	);
}
