import type { MRT_ColumnFiltersState, MRT_RowData, MRT_SortingState, MRT_TableOptions } from "material-react-table";
import z from "zod/v4";

export const createDefaultTableOptions = <TData extends MRT_RowData>(): Partial<MRT_TableOptions<TData>> => ({
	enableGlobalFilter: false,
	enableRowPinning: false,
	initialState: { showColumnFilters: true },
	enableFacetedValues: true,
	enableColumnFilters: true,
	// 180px truncates most avatar + name cells; 220px keeps them readable by
	// swiping the table instead of cutting the name off.
	defaultColumn: { size: 220 },
	enableDensityToggle: false,
	enableTopToolbar: true,
	enableFilters: true,
	// paginationDisplayMode: "pages",
	layoutMode: "grid",
	displayColumnDefOptions: makeRowActionsDefOptions(),
	enableFullScreenToggle: true,
	positionActionsColumn: "first",
	positionToolbarAlertBanner: "top",
	columnFilterDisplayMode: "subheader",
	// muiToolbarAlertBannerProps: () => ({
	// 	color: "error",
	// 	children: "Error loading data :(",
	// }),
	muiTableBodyCellProps: {
		sx: { paddingLeft: 1, paddingRight: 1, paddingTop: 0.25, paddingBottom: 0.25 },
	},
	// Tighter header padding on phones leaves room for the label beside the sort
	// button instead of ellipsizing every header down to a couple of letters.
	muiTableHeadCellProps: {
		sx: {
			paddingLeft: { xs: 1, sm: 2 },
			paddingRight: { xs: 1, sm: 2 },
			// Range filters show two inputs side by side, which leaves each one too
			// narrow for a full date and time, so they stack.
			"& .MuiCollapse-root .MuiBox-root": { gridTemplateColumns: "1fr" },
		},
	},
	// The picker input defaults to a fixed 160px box that clips "MM/DD/YYYY hh:mm aa".
	muiFilterDateTimePickerProps: { slotProps: { textField: { fullWidth: true, sx: { width: "100%" } } } },
	muiFilterDatePickerProps: { slotProps: { textField: { fullWidth: true, sx: { width: "100%" } } } },
});

export type Updater<T> = T | ((old: T) => T);
export type OnChangeFn<T> = (updaterOrValue: Updater<T>) => void;

export const dateTimeColumnSize = 150;

export const makeRowActionsDefOptions = (count: number = 1) => {
	return {
		"mrt-row-actions": {
			size: 60 * count, //if using layoutMode that is not 'semantic', the columns will not auto-size, so you need to set the size manually
			grow: false,
			header: "",
		},
	};
};

export const makeSchemaDefaults = <T>({
	defaultColumn,
	defaultDesc = true,
	pageSize = 25,
}: {
	defaultColumn: keyof T;
	defaultDesc?: boolean;
	pageSize?: number;
}) => {
	return {
		pagination: {
			pageIndex: 0,
			pageSize: pageSize,
		},
		sorting: [
			{
				id: defaultColumn,
				desc: defaultDesc,
			},
		],
		columnFilters: [],
	};
};

export const makeSchemaState = (
	defaultSortColumn: string = "",
	defaultDesc: boolean = true,
	defaultPageSize: number = 25,
) => {
	return z.object({
		pagination: z
			.object({
				pageIndex: z.number().int().min(0).catch(0),
				pageSize: z.number().int().positive().catch(defaultPageSize),
			})
			.default({ pageIndex: 0, pageSize: defaultPageSize })
			.optional(),
		columnFilters: z
			.object({
				id: z.string(),
				value: z.unknown(),
			})
			.array()
			.default([])
			.optional(),
		sorting: z
			.object({
				id: z.string(),
				desc: z.boolean().catch(true),
			})
			.array()
			.default(
				defaultSortColumn !== ""
					? [
							{
								id: defaultSortColumn,
								desc: Boolean(defaultDesc),
							},
						]
					: [],
			)
			.optional(),
	});
};
export const defaultSearchSchema = makeSchemaState();

type SearchSchema = z.infer<typeof defaultSearchSchema>;

export const setColumnFilter = (search: SearchSchema, id: string, value: unknown) => {
	const columnFilters = [...(search.columnFilters ?? []).filter((f) => f.id !== id), { id, value }];
	return {
		...search,
		columnFilters,
	};
};

export const filterValue = <T>(id: keyof T, s?: MRT_ColumnFiltersState): string | unknown | undefined =>
	s?.find((filter) => filter.id === id)?.value;

export const filterValueString = <T>(id: keyof T, s?: MRT_ColumnFiltersState): string | undefined => {
	const v = s?.find((filter) => filter.id === id)?.value;
	if (v) {
		return String(v);
	}

	return undefined;
};

export const filterValueNumber = <T>(id: keyof T, s?: MRT_ColumnFiltersState): number =>
	Number(s?.find((filter) => filter.id === id)?.value ?? 0);

export const filterValueNumberArray = <T, V extends number>(id: keyof T, s?: MRT_ColumnFiltersState): V[] =>
	(s?.find((filter) => filter.id === id)?.value as V[]) ?? ([] as V[]);

export const filterValueBool = <T>(id: keyof T, s?: MRT_ColumnFiltersState): boolean | undefined => {
	const v = s?.find((filter) => filter.id === id)?.value;
	if (v !== undefined) {
		return Boolean(v);
	}

	return undefined;
};

export const filterValueDefault = <T>(id: keyof T, defaultValue?: unknown, s?: MRT_ColumnFiltersState) =>
	filterValue(id, s) ?? defaultValue;

export const sortValueDefault = (sorting: MRT_SortingState, id: string, desc: boolean = true) =>
	sorting?.find((sort) => sort) ?? { id, desc };

/**
 * Converts string date values in a column filter into Date objects.
 *
 * Filter values are persisted in the URL as ISO strings, but the date pickers
 * need Date objects to render the selected range instead of appearing empty.
 * Filter ids may be omitted to convert every array filter value.
 */
export const toDateColumnFilters = (
	columnFilters: MRT_ColumnFiltersState | undefined,
	ids: string[] = [],
): MRT_ColumnFiltersState => {
	return (columnFilters ?? []).map((filter) => {
		if ((ids.length > 0 && !ids.includes(filter.id)) || !Array.isArray(filter.value)) {
			return filter;
		}

		return {
			...filter,
			value: filter.value.map((value) => {
				if (value instanceof Date || value === null || value === undefined || value === "") {
					return value;
				}

				const date = new Date(String(value));

				return Number.isNaN(date.getTime()) ? value : date;
			}),
		};
	});
};

export const filterValueDate = <T>(id: keyof T, s?: MRT_ColumnFiltersState): Date | string => {
	try {
		const found = s?.find((filter) => filter.id === id)?.value;
		if (!found) return "";
		const d = new Date(String(found));
		if (d instanceof Date && !Number.isNaN(d.getTime())) {
			return d;
		}
		return "";
	} catch {
		return "";
	}
};
