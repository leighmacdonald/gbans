import { describe, expect, it } from "vitest";

type Schema = {
	safeParse: (value: unknown) => { success: boolean; data?: Record<string, unknown> };
};

const loadSchema = async () => {
	const { Route } = await import("./_auth.stats.tsx");
	return Route.options.validateSearch as unknown as Schema;
};

describe("stats search schema", () => {
	it("keeps a numeric stats bucket id", async () => {
		const schema = await loadSchema();
		const parsed = schema.safeParse({ statsBucketId: 2 });
		expect(parsed.success).toBe(true);
		expect(parsed.data?.statsBucketId).toBe(2);
	});

	it("drops the camel-cased statsBucketID key", async () => {
		const schema = await loadSchema();
		const parsed = schema.safeParse({ statsBucketID: 2 });
		expect(parsed.success).toBe(true);
		expect(parsed.data?.statsBucketId).toBeUndefined();
	});
});
