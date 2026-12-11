import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import Typography from "@mui/material/Typography";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import { useMemo, useState } from "react";
import type { PersonConnection } from "../../rpc/network/v1/network_pb.ts";
import { queryConnections } from "../../rpc/network/v1/network-NetworkService_connectquery.ts";
import { renderTimestamp } from "../../util/time.ts";
import type { CellProps, RowProps } from "./cellRenderers";
import { createDefaultTableOptions } from "./options.ts";
import { SortableTable } from "./SortableTable.tsx";

``;

const columnHelper = createMRTColumnHelper<PersonConnection>();
const defaultOptions = createDefaultTableOptions<PersonConnection>();

const createdCell = ({ cell }: CellProps<Timestamp>) => <Typography>{renderTimestamp(cell.getValue())}</Typography>;

const nameCell = ({ cell }: CellProps<string>) => <Typography>{cell.getValue()}</Typography>;

const ipCell = ({ cell }: CellProps<string>) => <Typography>{cell.getValue()}</Typography>;

const serverCell = ({ row }: RowProps<PersonConnection>) => <Typography>{row.original.serverNameShort}</Typography>;

export const IPHistoryTable = ({ steamId }: { steamId: string }) => {
	const [columnFilters, setColumnFilters] = useState<MRT_ColumnFiltersState>([]);
	const [globalFilter, setGlobalFilter] = useState("");
	const [sorting, setSorting] = useState<MRT_SortingState>([]);
	const [pagination, setPagination] = useState<MRT_PaginationState>({
		pageIndex: 0,
		pageSize: 50,
	});

	const sort = sorting.find((sort) => sort);

	const { data, isLoading, isError } = useQuery(queryConnections, {
		steamId: steamId.toString(),
		filter: {
			limit: String(pagination.pageSize),
			offset: String(pagination.pageIndex * pagination.pageSize),
			orderBy: sort ? sort.id : "createdOn",
			desc: sort ? sort.desc : false,
		},
	});

	const columns = useMemo(() => {
		return [
			columnHelper.accessor("createdOn", {
				header: "Created",
				size: 120,
				Cell: createdCell,
			}),
			columnHelper.accessor("personaName", {
				header: "Name",
				Cell: nameCell,
			}),
			columnHelper.accessor("ipAddr", {
				header: "IP Address",
				size: 120,
				Cell: ipCell,
			}),
			columnHelper.accessor("serverId", {
				header: "Server",
				size: 120,
				Cell: serverCell,
			}),
		];
	}, []);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.connection ?? [],
		// rowCount: data?.count ?? 0,
		enableFilters: true,
		enableHiding: true,
		enableFacetedValues: true,
		state: {
			isLoading,
			columnFilters,
			globalFilter,
			pagination,
			sorting,
			showAlertBanner: isError,
		},
		onColumnFiltersChange: setColumnFilters,
		onGlobalFilterChange: setGlobalFilter,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		initialState: {
			...defaultOptions.initialState,
			sorting: [{ id: "banId", desc: true }],
			columnVisibility: {
				sourceId: false,
			},
		},
	});

	return <SortableTable table={table} title={"Player IP History"} hideHeader />;
};
