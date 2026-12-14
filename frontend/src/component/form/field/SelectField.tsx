import FormControl from "@mui/material/FormControl";
import FormHelperText from "@mui/material/FormHelperText";
import InputLabel from "@mui/material/InputLabel";
import Select, { type SelectProps } from "@mui/material/Select";
import { useSelector } from "@tanstack/react-form";
import type { ReactNode } from "react";
import { useFieldContext } from "../../../contexts/formContext.tsx";
import { renderHelpText } from "./renderHelpText.ts";

type Props<TData> = {
	label?: string;
	items: TData[];
	renderItem: (item: TData) => ReactNode;
	helperText?: ReactNode | string;
	handleChange?: (item: TData) => void;
} & SelectProps;

export const SelectField = <TData,>(props: Props<TData>) => {
	const field = useFieldContext<TData>();
	const errors = useSelector(field.store, (state) => state.meta.errors);
	// Subscribe to the value explicitly: without this, programmatic updates
	// (form.setFieldValue, e.g. filling the default stats bucket once it
	// loads) never re-render the select and the dropdown stays blank.
	const value = useSelector(field.store, (state) => state.value);
	const labelId = `select-label-${props.name}`;

	return (
		<FormControl fullWidth error={errors.length > 0}>
			{/* The outline only notches around the label when the select is told which
			    label belongs to it, otherwise the label is drawn through the border
			    and reads as cut off. */}
			<InputLabel id={labelId}>{props.label}</InputLabel>
			<Select
				labelId={labelId}
				label={props.label}
				disabled={props.disabled}
				color={field.state.meta.isValid ? "success" : props.color}
				onClick={props.onClick}
				value={value ?? (props.multiple ? [] : "")}
				multiple={props.multiple}
				id={`select-${props.name}`}
				fullWidth
				onChange={(event) => {
					field.handleChange(event.target.value as TData);
					if (props.handleChange) {
						props.handleChange(event.target.value as TData);
					}
				}}
			>
				{props.items.map((i) => {
					return props.renderItem(i);
				})}
			</Select>
			<FormHelperText>{renderHelpText(errors, props.helperText)}</FormHelperText>
		</FormControl>
	);
};

export default SelectField;
