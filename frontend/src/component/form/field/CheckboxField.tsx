import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import FormHelperText from "@mui/material/FormHelperText";
import { useSelector } from "@tanstack/react-form";
import { useFieldContext } from "../../../contexts/formContext.tsx";
import { renderHelpText } from "./renderHelpText.ts";

type Props = {
	readonly disabled?: boolean;
	readonly label?: string;
	readonly helperText?: string;
};

export const CheckboxField = ({ label, helperText, disabled = false }: Props) => {
	const field = useFieldContext<boolean>();
	const errors = useSelector(field.store, (state) => state.meta.errors);

	return (
		<Box
			sx={{
				justifyContent: "flex-start",
				alignItems: "center",
				marginTop: 1,
			}}
		>
			<FormGroup>
				<FormControlLabel
					control={
						<Checkbox
							onChange={(_, v) => {
								field.handleChange(v);
							}}
							onBlur={field.handleBlur}
							checked={Boolean(field.state.value)}
							name={field.name}
							disabled={disabled}
						/>
					}
					label={label}
				/>
			</FormGroup>
			{(helperText || errors.length > 0) && (
				<FormHelperText error={errors.length > 0} sx={{ marginTop: 0, marginLeft: 4 }}>
					{renderHelpText(errors, helperText)}
				</FormHelperText>
			)}
		</Box>
	);
};

export default CheckboxField;
