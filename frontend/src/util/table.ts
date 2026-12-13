import { intervalToDuration } from "date-fns";
import { z } from "zod/v4";
export enum RowsPerPage {
	Ten = 10,
	TwentyFive = 25,
	Fifty = 50,
	Hundred = 100,
}

export const isPermanentBan = (start: Date, end: Date): boolean => {
	const dur = intervalToDuration({
		start,
		end,
	});
	const { years } = dur;
	return years != null && years > 5;
};

export const commonTableSearchSchema = z.object({
	pageIndex: z.number().optional().catch(0),
	pageSize: z.number().optional().catch(RowsPerPage.TwentyFive),
	sortOrder: z.enum(["desc", "asc"]).optional().catch("desc"),
});

export type Order = "asc" | "desc";

/**
 * Keeps a page index inside the range of existing pages. Paging state can end up
 * past the last page when the row count or page size changes, which would
 * otherwise render an empty list.
 */
export const clampPageIndex = (pageIndex: number, count: number, pageSize: RowsPerPage | number): number => {
	if (pageSize <= 0) {
		return 0;
	}

	const lastPage = Math.max(0, Math.ceil(count / pageSize) - 1);

	return Math.min(Math.max(0, pageIndex), lastPage);
};

/**
 * Selects the rows belonging to one page of a dataset that is fully loaded on
 * the client. Pairs with PaginatorLocal, which only tracks the page state.
 */
export const paginateLocal = <T>(rows: T[], pageIndex: number, pageSize: RowsPerPage | number): T[] => {
	const page = clampPageIndex(pageIndex, rows.length, pageSize);

	return rows.slice(page * pageSize, page * pageSize + pageSize);
};
