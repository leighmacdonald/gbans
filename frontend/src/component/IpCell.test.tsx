import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../hooks/useAuth.ts", () => ({ useAuth: () => ({ hasPermission: () => true }) }));
vi.mock("../hooks/useUserFlashCtx.ts", () => ({ useUserFlashCtx: () => ({ sendFlash: () => undefined }) }));

const { IpCell } = await import("./IpCell.tsx");

describe("IpCell", () => {
	it("renders a bundled country flag for countries with an svg", () => {
		const html = renderToString(<IpCell ipAddr={"10.0.0.1"} countryCode={"us"} />);

		expect(html).toContain("flag-icon-css-us");
		expect(html).toContain("10.0.0.1");
	});

	it("falls back to the flag emoji for countries without an svg", () => {
		const html = renderToString(<IpCell ipAddr={"10.0.0.2"} countryCode={"fr"} />);

		expect(html).toContain("\u{1F1EB}\u{1F1F7}");
	});

	it("renders a generic icon when the country is unknown", () => {
		const html = renderToString(<IpCell ipAddr={"10.0.0.3"} />);

		expect(html).toContain('data-testid="PublicIcon"');
		expect(html).toContain("10.0.0.3");
	});

	it("renders provided children instead of the plain ip text", () => {
		const html = renderToString(
			<IpCell ipAddr={"10.0.0.4"} countryCode={"de"}>
				<button type={"button"}>filter me</button>
			</IpCell>,
		);

		expect(html).toContain("filter me");
	});
});
