import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { createMRTColumnHelper, type MRT_ColumnFiltersState, useMaterialReactTable } from "material-react-table";
import { useMemo, useState } from "react";
import type { Message } from "../../rpc/chat/v1/chat_pb.ts";
import { query } from "../../rpc/chat/v1/chat-ChatService_connectquery.ts";
import { stringToColour } from "../../util/colours.ts";
import { PersonCell } from "../PersonCell.tsx";
import { createDefaultTableOptions } from "./options.ts";
import { SortableTable } from "./SortableTable.tsx";
import { TableCellRelativeDateField } from "./TableCellRelativeDateField.tsx";

const columnHelper = createMRTColumnHelper<Message>();
const defaultOptions = createDefaultTableOptions<Message>();

type ServerCellProps = {
	cell: {
		getValue: () => string | undefined;
		column: {
			getFilterValue: () => unknown;
			setFilterValue: (value: string | undefined) => void;
		};
	};
};

const ServerCell = ({ cell }: ServerCellProps) => {
	const serverName = cell.getValue() ?? "";
	const isFilteredOnServer = cell.column.getFilterValue() === serverName;

	return (
		<Button
			variant="text"
			onClick={() => cell.column.setFilterValue(isFilteredOnServer ? undefined : serverName)}
			sx={{
				color: stringToColour(serverName),
				textTransform: "none",
				padding: 0,
				minWidth: 0,
			}}
		>
			{serverName}
		</Button>
	);
};

const CreatedOnCell = ({ cell }: { cell: { getValue: () => unknown } }) => (
	<TableCellRelativeDateField date={timestampDate(cell.getValue() as Timestamp)} />
);

const NameCell = ({ row }: { row: { original: Message } }) => (
	<PersonCell
		steamId={row.original.steamId}
		avatarHash={row.original.avatarHash}
		personaName={row.original.personaName}
	/>
);

const BodyCell = ({ cell }: { cell: { getValue: () => unknown } }) => (
	<Typography
		variant={"body1"}
		sx={{
			padding: 0,
		}}
	>
		{cell.getValue() as string}
	</Typography>
);

export const ChatTable = ({ steamId }: { steamId: string }) => {
	const [columnFilters, setColumnFilters] = useState<MRT_ColumnFiltersState>([]);

	const { data, isLoading, isError } = useQuery(query, {
		steamId: steamId,
		filter: { limit: "2500", orderBy: "person_message_id", desc: true },
	});

	const columns = useMemo(
		() => [
			columnHelper.accessor("serverName", {
				header: "Server",
				grow: false,
				size: 140,
				filterVariant: "select",
				filterFn: "equalsString",
				Cell: ServerCell,
			}),

			columnHelper.accessor("createdOn", {
				header: "Created",
				grow: false,
				enableColumnFilter: false,
				Cell: CreatedOnCell,
			}),

			columnHelper.accessor("personaName", {
				header: "Name",
				grow: false,
				Cell: NameCell,
			}),

			columnHelper.accessor("body", {
				header: "Message",
				grow: true,
				Cell: BodyCell,
			}),
		],
		[],
	);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: data?.messages ?? [],
		enableFilters: true,
		enableRowActions: false,
		state: {
			isLoading,
			showAlertBanner: isError,
			columnFilters,
		},
		onColumnFiltersChange: setColumnFilters,
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: { personaName: false },
		},
	});

	return <SortableTable table={table} title={"Players"} hideHeader />;
};
