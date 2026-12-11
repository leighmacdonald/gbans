import type { Timestamp } from "@bufbuild/protobuf/wkt";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import { renderTimestamp, renderTimestampDateTime } from "../../util/time.ts";
import { CompactNumber } from "../CompactNumber.tsx";
import { BoolCell } from "./BoolCell.tsx";
import { TableCellString } from "./TableCellString.tsx";

/**
 * Minimal structural type of the cell render prop.
 *
 * Column definitions pass the full MRT cell context, but module level renderers only need
 * the accessor value, and keeping the requirement this narrow lets one renderer serve every
 * column that renders the same kind of value.
 */
export type CellProps<T = unknown> = { cell: { getValue: () => T } };

/** Minimal structural type of the row render prop, mirroring {@link CellProps}. */
export type RowProps<T> = { row: { original: T } };

export const compactNumberCell = ({ cell }: CellProps) => <CompactNumber value={cell.getValue()} />;

export const roundedCompactNumberCell = ({ cell }: CellProps<number>) => (
	<CompactNumber value={Math.round(cell.getValue())} />
);

export const typographyCell = ({ cell }: CellProps<ReactNode>) => <Typography>{cell.getValue()}</Typography>;

export const boolTableCell = ({ cell }: CellProps<boolean | null | undefined>) => (
	<BoolCell enabled={Boolean(cell.getValue())} />
);

export const stringCell = ({ cell }: CellProps<ReactNode>) => <TableCellString>{cell.getValue()}</TableCellString>;

export const timestampCell = ({ cell }: CellProps<Timestamp | undefined>) => (
	<TableCellString>{renderTimestamp(cell.getValue())}</TableCellString>
);

export const timestampDateTimeCell = ({ cell }: CellProps<Timestamp | undefined>) => (
	<Typography>{renderTimestampDateTime(cell.getValue())}</Typography>
);
