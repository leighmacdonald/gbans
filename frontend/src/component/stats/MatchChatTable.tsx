import ChatIcon from "@mui/icons-material/Chat";
import Typography from "@mui/material/Typography";
import { createMRTColumnHelper, useMaterialReactTable } from "material-react-table";
import { useMemo } from "react";
import type { PersonDisplay } from "../../rpc/person/v1/person_core_pb";
import { formatMatchClock } from "../../util/time.ts";
import { PersonCell } from "../PersonCell";
import type { CellProps, RowProps } from "../table/cellRenderers";
import { shortHeader } from "../table/columnHeaders";
import { createDefaultTableOptions } from "../table/options";
import { SortableTable } from "../table/SortableTable";
import type { ChatFeedEntry } from "./match";

const chatColumnHelper = createMRTColumnHelper<ChatFeedEntry>();
const defaultChatOptions = createDefaultTableOptions<ChatFeedEntry>();

const roundCell = ({ cell }: CellProps<number>) => {
	const round = cell.getValue();
	return round > 0 ? round : "—";
};

const matchClockCell = ({ cell }: CellProps<number>) => formatMatchClock(cell.getValue());

const playerCell = (players: Record<string, PersonDisplay>, { row }: RowProps<ChatFeedEntry>) => {
	const p: PersonDisplay | undefined = players[row.original.steamId];
	if (!p) {
		return <Typography variant="body2">{row.original.name}</Typography>;
	}
	return <PersonCell steamId={p.steamId} avatarHash={p.avatarHash} personaName={p.name} />;
};

export const MatchChatTable = ({
	chat,
	players,
}: {
	chat: ChatFeedEntry[];
	players: Record<string, PersonDisplay>;
}) => {
	const columns = useMemo(
		() => [
			chatColumnHelper.accessor("round", {
				...shortHeader("Round", "Round number"),
				size: 70,
				grow: false,
				Cell: roundCell,
			}),
			chatColumnHelper.accessor("tick", {
				...shortHeader("Tick", "Demo tick"),
				size: 80,
				grow: false,
			}),
			chatColumnHelper.accessor("ticksSinceStart", {
				...shortHeader("Time", "Match time"),
				size: 80,
				grow: false,
				Cell: matchClockCell,
			}),
			chatColumnHelper.accessor("steamId", {
				...shortHeader("Player", "Player"),
				grow: false,
				Cell: playerCell.bind(undefined, players),
			}),
			chatColumnHelper.accessor("body", {
				...shortHeader("Message", "Chat message"),
				grow: true,
			}),
		],
		[players],
	);

	const table = useMaterialReactTable({
		...defaultChatOptions,
		columns,
		data: chat,
		enableColumnActions: false,
		initialState: {
			...defaultChatOptions.initialState,
			pagination: { pageIndex: 0, pageSize: 10 },
		},
	});

	if (chat.length === 0) {
		return null;
	}

	return <SortableTable table={table} title={"Match Chat"} iconLeft={<ChatIcon />} />;
};
