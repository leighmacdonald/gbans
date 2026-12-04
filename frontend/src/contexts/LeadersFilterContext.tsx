import { createContext } from "react";
import { noop } from "../util/lists.ts";

// The weapon name filter lives in the leaders layout so it stays beside the
// Weapons tab; only the weapons page consumes it.
export const LeadersFilterContext = createContext({
	filter: "",
	setFilter: () => {
		noop();
	},
});
