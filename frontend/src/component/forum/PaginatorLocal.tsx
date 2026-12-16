import TablePagination from "@mui/material/TablePagination";
import type { RowsPerPage } from "../../util/table.ts";

/**
 * A paginator for use when all data is available in the client, ie. no LazyTable
 *
 * @param count
 * @param page
 * @param rows
 * @param onRowsChange
 * @param onPageChange
 * @constructor
 */
export const PaginatorLocal = ({
	count,
	page,
	rows,
	onRowsChange,
	onPageChange,
}: {
	count: number;
	page: number;
	rows: number;
	onRowsChange: (rows: RowsPerPage) => void;
	onPageChange: (page: number) => void;
}) => {
	return (
		<TablePagination
			showFirstButton
			showLastButton
			padding={"none"}
			component={"div"}
			count={count}
			page={page}
			rowsPerPage={rows}
			// The rows-per-page selector plus the range and four page buttons do
			// not fit a phone width, so the selector is hidden on xs.
			sx={{
				overflow: "hidden",
				"& .MuiTablePagination-toolbar": {
					minHeight: 40,
					px: { xs: 0, sm: 2 },
					justifyContent: "flex-end",
				},
				"& .MuiTablePagination-spacer": { display: "none" },
				"& .MuiTablePagination-selectLabel": { display: { xs: "none", sm: "block" } },
				"& .MuiTablePagination-input": { display: { xs: "none", sm: "inline-flex" } },
				"& .MuiTablePagination-displayedRows": { ml: 0 },
				"& .MuiTablePagination-actions": { ml: { xs: 0.5, sm: 2 } },
			}}
			onRowsPerPageChange={async (event) => {
				onRowsChange(Number(event.target.value));
			}}
			onPageChange={async (_, newPage: number) => {
				onPageChange(newPage);
			}}
		/>
	);
};
