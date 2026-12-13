import { describe, expect, it } from "vitest";
import { forumPagingDefaults, forumSearchSchema } from "./forumSearch.ts";

describe("forumSearchSchema", () => {
	it("coerces paging values that arrive as query strings", () => {
		const search = forumSearchSchema.parse({ pageIndex: "2", pageSize: "50" });

		expect(search.pageIndex).toBe(2);
		expect(search.pageSize).toBe(50);
	});

	it("leaves absent parameters out so the URL stays clean", () => {
		expect(forumSearchSchema.parse({})).toEqual({});
	});

	it("falls back to the defaults for unusable values", () => {
		const search = forumSearchSchema.parse({ pageIndex: "-1", pageSize: "lots" });

		expect(search.pageIndex).toBe(0);
		expect(search.pageSize).toBe(forumPagingDefaults.pageSize);
	});

	it("ignores unrelated parameters", () => {
		const search = forumSearchSchema.parse({ pageIndex: "1", pageSize: "25", other: "x" });

		expect(Object.keys(search).sort()).toEqual(["pageIndex", "pageSize"]);
	});
});
