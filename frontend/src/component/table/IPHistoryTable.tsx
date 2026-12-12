import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import Button from "@mui/material/Button";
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
import { IpCell } from "../IpCell.tsx";
import type { CellProps, RowProps } from "./cellRenderers";
import { createDefaultTableOptions } from "./options.ts";
import { SortableTable } from "./SortableTable.tsx";

const columnHelper = createMRTColumnHelper<PersonConnection>();
const defaultOptions = createDefaultTableOptions<PersonConnection>();

const createdCell = ({ cell }: CellProps<Timestamp>) => <Typography>{renderTimestamp(cell.getValue())}</Typography>;

type FilterToggleCellProps = {
	cell: {
		getValue: () => string | undefined;
		column: {
			getFilterValue: () => unknown;
			setFilterValue: (value: string | undefined) => void;
		};
	};
};

/** Renders the value as a button that toggles the column filter for that value. */
const FilterToggleCell = ({ cell }: FilterToggleCellProps) => {
	const value = cell.getValue() ?? "";

	if (value === "") {
		return <Typography />;
	}

	const isFiltered = cell.column.getFilterValue() === value;

	return (
		<Button
			variant="text"
			onClick={() => cell.column.setFilterValue(isFiltered ? undefined : value)}
			sx={{
				padding: 0,
				minWidth: 0,
				justifyContent: "flex-start",
				textAlign: "left",
				textTransform: "none",
				color: isFiltered ? "primary.main" : "text.primary",
			}}
		>
			{value}
		</Button>
	);
};

const ipCell = ({ cell, row }: CellProps<string> & RowProps<PersonConnection>) => (
	<IpCell ipAddr={cell.getValue()} countryCode={row.original.countryCode}>
		<FilterToggleCell cell={cell} />
	</IpCell>
);

export const IPHistoryTable = ({ steamId }: { steamId: string }) => {
	const [columnFilters, setColumnFilters] = useState<MRT_ColumnFiltersState>([]);
	const [globalFilter, setGlobalFilter] = useState("");
	const [sorting, setSorting] = useState<MRT_SortingState>([{ id: "createdOn", desc: true }]);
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
			desc: sort ? sort.desc : true,
		},
	});

	const columns = useMemo(() => {
		return [
			columnHelper.accessor("createdOn", {
				header: "Created",
				size: 120,
				enableColumnFilter: false,
				Cell: createdCell,
			}),
			columnHelper.accessor("personaName", {
				header: "Name",
				Cell: FilterToggleCell,
			}),
			columnHelper.accessor("ipAddr", {
				header: "IP Address",
				size: 190,
				Cell: ipCell,
			}),
			columnHelper.accessor("serverNameShort", {
				header: "Server",
				size: 120,
				filterVariant: "select",
				filterFn: "equalsString",
				Cell: FilterToggleCell,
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
		},
	});

	return <SortableTable table={table} title={"Player IP History"} hideHeader />;
};
