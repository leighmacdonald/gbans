import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ connections: [] as unknown[] }));

vi.mock("@connectrpc/connect-query", () => ({
	useQuery: () => ({ data: { connection: state.connections }, isLoading: false, isError: false }),
}));

const { IPHistoryTable } = await import("./IPHistoryTable.tsx");

const connection = (ipAddr: string, personaName: string, serverNameShort: string) => ({
	personConnectionId: 1n,
	ipAddr,
	personaName,
	serverNameShort,
	steamId: 76561198021802443n,
	createdOn: { seconds: 1700000000n, nanos: 0 },
});

describe("IPHistoryTable", () => {
	it("renders the name, ip and server values as filter toggles", () => {
		state.connections = [connection("10.0.0.1", "Alice", "atl-3"), connection("10.0.0.2", "Bob", "mia-1")];

		const html = renderToString(<IPHistoryTable steamId={"76561198021802443"} />);

		// Every value is a button that sets the column filter when clicked.
		for (const value of ["Alice", "Bob", "10.0.0.1", "10.0.0.2", "atl-3", "mia-1"]) {
			expect(html).toContain(`>${value}</button>`);
		}

		// The created column cannot be filtered, the server column uses a select input.
		expect(html.match(/<tr/g)).toHaveLength(3);
		expect(html).toContain("combobox");
	});
});
