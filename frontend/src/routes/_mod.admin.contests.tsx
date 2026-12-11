import { useQuery } from "@connectrpc/connect-query";
import NiceModal from "@ebay/nice-modal-react";
import AddIcon from "@mui/icons-material/Add";
import EditIcon from "@mui/icons-material/Edit";
import Grid from "@mui/material/Grid";
import IconButton from "@mui/material/IconButton";
import { createFileRoute } from "@tanstack/react-router";
import { createMRTColumnHelper, useMaterialReactTable } from "material-react-table";
import { useCallback, useMemo } from "react";
import { ContestEditor } from "../component/modal/ContestEditor.tsx";
import { boolTableCell, type CellProps, stringCell, timestampCell } from "../component/table/cellRenderers.tsx";
import { createDefaultTableOptions } from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { TableCellString } from "../component/table/TableCellString.tsx";
import type { Contest } from "../rpc/contest/v1/contest_pb.ts";
import { contests } from "../rpc/contest/v1/contest-Service_connectquery.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { logErr } from "../util/errors.ts";

const columnHelper = createMRTColumnHelper<Contest>();
const defaultOptions = createDefaultTableOptions<Contest>();

const permissionCell = ({ cell }: CellProps<Permission>) => (
	<TableCellString>{Permission[cell.getValue()]}</TableCellString>
);

export const Route = createFileRoute("/_mod/admin/contests")({
	component: AdminContests,
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Contests", description: "Manage contests." }),
	}),
});

function AdminContests() {
	const { data, isError, isLoading } = useQuery(contests);

	const onEditContest = useCallback(async (contest?: Contest) => {
		try {
			await NiceModal.show(ContestEditor, { contest });
		} catch (e) {
			logErr(e);
		}
	}, []);

	const columns = useMemo(
		() => [
			columnHelper.accessor("title", {
				header: "Title",
				grow: true,
				Cell: stringCell,
			}),
			columnHelper.accessor("public", {
				header: "Public",
				grow: false,
				filterVariant: "checkbox",
				Cell: boolTableCell,
			}),

			columnHelper.accessor("hideSubmissions", {
				meta: { tooltip: "Are submissions hidden from public" },
				header: "Hide Sub.",
				enableColumnFilter: false,
				grow: false,
				Cell: boolTableCell,
			}),
			columnHelper.accessor("voting", {
				meta: { tooltip: "Is voting enabled on submissions" },
				header: "Voting",
				filterVariant: "checkbox",
				grow: false,
				Cell: boolTableCell,
			}),
			columnHelper.accessor("downVotes", {
				meta: {
					tooltip: "Is down voting enabled. Required voting to be enabled",
				},
				header: "Down Votes",
				enableColumnFilter: false,
				enableSorting: false,
				grow: false,
				Cell: boolTableCell,
			}),
			columnHelper.accessor("maxSubmissions", {
				meta: { tooltip: "Max number of submissions a single user can make" },
				header: "Max Subs.",
				grow: false,
				Cell: stringCell,
			}),
			columnHelper.accessor("requiredPermission", {
				meta: { tooltip: "Permission required to participate" },
				header: "Required Permission",
				enableColumnFilter: false,
				grow: false,
				Cell: permissionCell,
			}),
			columnHelper.accessor("dateStart", {
				meta: { tooltip: "Start date" },
				header: "Starts",
				filterVariant: "date",
				grow: false,
				Cell: timestampCell,
			}),
			columnHelper.accessor("dateEnd", {
				meta: { tooltip: "End date" },
				filterVariant: "date",
				header: "Ends",
				grow: false,
				Cell: timestampCell,
			}),
			columnHelper.accessor("updatedOn", {
				header: "Updated",
				filterVariant: "date",
				grow: false,
				Cell: timestampCell,
			}),
		],
		[],
	);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.contests ?? [],
		enableFilters: true,
		enableHiding: true,
		enableFacetedValues: true,
		state: {
			isLoading,
			showAlertBanner: isError,
		},
		initialState: {
			...defaultOptions.initialState,
			sorting: [{ id: "banId", desc: true }],
			columnVisibility: {
				title: true,
				maxSubmissions: false,
				downVotes: false,
				hideSubmissions: false,
				voting: true,
				requiredPermission: false,
				dateStart: true,
				dateEnd: true,
				createdOn: false,
				updatedOn: false,
			},
		},
		enableRowActions: true,
		renderRowActionMenuItems: ({ row }) => [
			<IconButton color={"warning"} onClick={() => onEditContest(row.original)} key={row.id}>
				<EditIcon />
			</IconButton>,
		],
	});

	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<SortableTable
					table={table}
					title={"User Submission Contests"}
					buttons={[
						<IconButton
							key={"add-button"}
							sx={{ color: "primary.contrastText" }}
							onClick={async () => {
								await onEditContest();
							}}
						>
							<AddIcon />
						</IconButton>,
					]}
				/>
			</Grid>
		</Grid>
	);
}
