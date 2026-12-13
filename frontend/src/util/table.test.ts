import { describe, expect, it } from "vitest";
import { clampPageIndex, paginateLocal, RowsPerPage } from "./table.ts";

const rows = Array.from({ length: 51 }, (_, index) => index + 1);

describe("paginateLocal", () => {
	it("returns the first page", () => {
		expect(paginateLocal(rows, 0, RowsPerPage.TwentyFive)).toEqual(rows.slice(0, 25));
	});

	it("returns a later page", () => {
		expect(paginateLocal(rows, 1, RowsPerPage.TwentyFive)).toEqual(rows.slice(25, 50));
	});

	it("returns the partial last page", () => {
		expect(paginateLocal(rows, 2, RowsPerPage.TwentyFive)).toEqual([51]);
	});

	it("clamps a page index past the end instead of returning nothing", () => {
		expect(paginateLocal(rows, 99, RowsPerPage.TwentyFive)).toEqual([51]);
	});

	it("returns an empty list when there are no rows", () => {
		expect(paginateLocal([], 3, RowsPerPage.TwentyFive)).toEqual([]);
	});

	it("splits without gaps or duplicates", () => {
		const collected = [0, 1, 2].flatMap((page) => paginateLocal(rows, page, RowsPerPage.TwentyFive));
		expect(collected).toEqual(rows);
	});
});

describe("clampPageIndex", () => {
	it("keeps an in range page", () => {
		expect(clampPageIndex(1, 51, 25)).toBe(1);
	});

	it("clamps below zero", () => {
		expect(clampPageIndex(-4, 51, 25)).toBe(0);
	});

	it("clamps past the last page", () => {
		expect(clampPageIndex(9, 51, 25)).toBe(2);
	});

	it("returns zero for an empty dataset", () => {
		expect(clampPageIndex(2, 0, 25)).toBe(0);
	});

	it("returns zero for a non positive page size", () => {
		expect(clampPageIndex(2, 51, 0)).toBe(0);
	});
});
