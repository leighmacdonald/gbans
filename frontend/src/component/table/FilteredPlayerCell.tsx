import { useTheme } from "@mui/material/styles";
import { PersonCell } from "../PersonCell.tsx";
import RouterLink from "../RouterLink.tsx";
import { setColumnFilter } from "./options.ts";

/**
 * Player cell whose name links back to the same page with a column filter applied for that player.
 */
export const FilteredPlayerCell = ({
	to,
	steamId,
	avatarHash,
	personaName,
	filterId,
	filterValue,
	search,
	label,
}: {
	to: string;
	steamId: string;
	avatarHash?: string;
	personaName?: string;
	filterId: string;
	/** Defaults to the steamId so filtering by the player is the common case. */
	filterValue?: unknown;
	search: Parameters<typeof setColumnFilter>[0];
	label?: string;
}) => {
	const theme = useTheme();

	return (
		<PersonCell steamId={steamId} avatarHash={avatarHash} personaName={personaName}>
			<RouterLink
				style={{
					color: theme.palette.mode === "dark" ? theme.palette.primary.light : theme.palette.primary.dark,
				}}
				to={to}
				search={setColumnFilter(search, filterId, filterValue ?? steamId)}
			>
				{label ?? personaName}
			</RouterLink>
		</PersonCell>
	);
};
