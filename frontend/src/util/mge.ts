/** The URL-backed table state the MGE pages keep in the search string. */
export type MgeTableSearch = {
	pagination?: { pageIndex: number; pageSize: number };
	sorting?: { id: string; desc: boolean }[];
	columnFilters?: { id: string; value: unknown }[];
};

const defaultPageSize = 25;

/**
 * The MGE tables page and sort on the server, so every change in the URL state
 * has to be forwarded as a filter. Without it the whole table is returned at
 * once and the page locks up.
 */
export const mgeFilter = (search: MgeTableSearch) => {
	const pagination = search.pagination ?? { pageIndex: 0, pageSize: defaultPageSize };
	const sort = search.sorting?.find((entry) => entry);

	return {
		limit: String(pagination.pageSize),
		offset: String(pagination.pageIndex * pagination.pageSize),
		orderBy: sort?.id ?? "",
		desc: sort?.desc ?? true,
	};
};

/** Reads one column filter as a steam id, or undefined when it is not set. */
export const mgePlayerFilter = (search: MgeTableSearch, id: string): string | undefined => {
	const value = search.columnFilters?.find((filter) => filter.id === id)?.value;
	if (value === undefined || value === null || value === "") {
		return undefined;
	}

	return String(value);
};
