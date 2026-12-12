import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ messages: [] as unknown[] }));

vi.stubGlobal("localStorage", { getItem: () => "light" });

vi.mock("@connectrpc/connect-query", () => ({
	useQuery: () => ({ data: { messages: state.messages }, isLoading: false, isError: false }),
}));

vi.mock("../PersonCell.tsx", () => ({
	PersonCell: ({ personaName }: { personaName: string }) => <span>{personaName}</span>,
}));

const { ChatTable } = await import("./ChatTable.tsx");

const message = (id: bigint, serverName: string, personaName: string, body: string) => ({
	personMessageId: id,
	serverName,
	personaName,
	body,
	steamId: 76561198021802443n,
	avatarHash: "",
	createdOn: { seconds: 1700000000n, nanos: 0 },
});

describe("ChatTable", () => {
	it("renders the server filter toggle and select filter input", () => {
		state.messages = [message(1n, "atl-3", "Alice", "hello"), message(2n, "mia-1", "Bob", "hi")];

		const html = renderToString(<ChatTable steamId={"76561198021802443"} />);

		// Server names are rendered as clickable filter toggles.
		expect(html).toContain(">atl-3</button>");
		expect(html).toContain(">mia-1</button>");

		// The name column is hidden by default.
		expect(html).not.toContain("Alice");
		expect(html).not.toContain(">Name<");

		// A filter subheader row is rendered with the server column using a select input.
		expect(html.match(/<tr/g)).toHaveLength(3);
		expect(html).toContain("combobox");
	});
});
