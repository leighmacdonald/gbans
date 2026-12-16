import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import {
	type MRT_RowData,
	MRT_ShowHideColumnsButton,
	MRT_TableContainer,
	type MRT_TableInstance,
	MRT_TablePagination,
	MRT_ToggleFiltersButton,
	MRT_ToolbarAlertBanner,
} from "material-react-table";
import type { ReactNode } from "react";
import { emptyOrNullString } from "../../util/types";
import { VCenteredElement } from "../Heading";

type Props<TData extends MRT_RowData> = {
	table: MRT_TableInstance<TData>;
	title?: string;
	buttons?: ReactNode[];
	hideToolbarButtons?: boolean;
	hideHeader?: boolean;
	hidePagination?: boolean;
	unknownRowCount?: boolean;
	iconLeft?: ReactNode;
};

export const SortableTable = <TData extends MRT_RowData>({
	table,
	title,
	buttons,
	iconLeft,
	hideHeader = false,
	hideToolbarButtons = false,
	hidePagination = false,
	unknownRowCount = false,
}: Props<TData>) => {
	return (
		<Paper>
			{!hideHeader && (
				<Box
					sx={{
						backgroundColor: "primary.main",
						borderRadius: "4px 4px 0 0",
						padding: 1,
						display: "flex",
						// The title and its icon stay together on one line; buttons and
						// toolbar actions wrap below them on narrow screens.
						flexWrap: "wrap",
						alignItems: "center",
						columnGap: 2,
						rowGap: 1,
					}}
				>
					<Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0, color: "white" }}>
						{iconLeft && <VCenteredElement icon={iconLeft} />}
						{!emptyOrNullString(title) && (
							<Typography
								variant="h6"
								sx={{
									fontWeight: 900,
									color: "white",
								}}
							>
								{title}
							</Typography>
						)}
					</Box>
					{buttons && <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>{buttons}</Box>}
					<Box sx={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 1 }}>
						{!hideToolbarButtons && (
							<>
								<MRT_ShowHideColumnsButton table={table} sx={{ color: "primary.contrastText" }} />
								<MRT_ToggleFiltersButton table={table} sx={{ color: "primary.contrastText" }} />
								{/*<MRT_ToggleDensePaddingButton table={table} sx={{ color: "primary.contrastText" }} />*/}
								{/*<MRT_ToggleFullScreenButton table={table} sx={{ color: "primary.contrastText" }} />*/}
							</>
						)}
					</Box>
				</Box>
			)}

			<Box sx={{ display: "grid", width: "100%" }}>
				<MRT_ToolbarAlertBanner stackAlertBanner table={table} />
			</Box>

			<MRT_TableContainer table={table} />
			{!hidePagination && (
				<Box>
					<Box sx={{ display: "flex", justifyContent: "flex-end" }}>
						{unknownRowCount ? (
							<MRT_TablePagination table={table} />
						) : (
							<MRT_TablePagination table={table} />
						)}
					</Box>
				</Box>
			)}
		</Paper>
	);
};
