import { z } from "zod/v4";
import { RowsPerPage } from "../../util/table.ts";

/** Default paging state, also used to strip defaults out of the URL. */
export const forumPagingDefaults = {
	pageIndex: 0,
	pageSize: RowsPerPage.TwentyFive,
};

/**
 * Paging state for the forum pages, kept in the URL so a view can be linked to
 * and survives a reload. Query strings arrive as strings, so both values are
 * coerced rather than parsed as strict numbers.
 */
export const forumSearchSchema = z.object({
	// Left optional so a default view keeps a clean URL; callers apply the defaults.
	pageIndex: z.coerce.number().int().min(0).optional().catch(forumPagingDefaults.pageIndex),
	pageSize: z.coerce.number().int().positive().optional().catch(forumPagingDefaults.pageSize),
});

export type ForumSearch = z.infer<typeof forumSearchSchema>;

/**
 * Builds the search object for a page of results, leaving defaults out so the
 * URL only carries the values that differ from the default view.
 */
export const forumPagingSearch = (pageIndex: number, pageSize: number) => {
	return {
		...(pageIndex > forumPagingDefaults.pageIndex ? { pageIndex } : {}),
		...(pageSize !== forumPagingDefaults.pageSize ? { pageSize } : {}),
	};
};
