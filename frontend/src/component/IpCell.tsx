import PublicIcon from "@mui/icons-material/Public";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Menu from "@mui/material/Menu";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import React, { type PropsWithChildren, useCallback, useState } from "react";
import { Flag } from "./Flag.tsx";
import { IpLinksMenu } from "./IpLinksMenu.tsx";

export type IpCellProps = {
	ipAddr: string;
	// GeoIP country code of the address. The country flag is used as the menu trigger.
	countryCode?: string;
	onFilterIp?: (ipAddr: string) => void;
} & PropsWithChildren;

const IpCellInner = ({ ipAddr, countryCode, onFilterIp, children }: IpCellProps) => {
	const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
	const open = Boolean(anchorEl);

	const handleClick = (event: React.MouseEvent<HTMLElement>) => {
		setAnchorEl(event.currentTarget);
	};

	const handleClose = useCallback(() => {
		setAnchorEl(null);
	}, []);

	return (
		<>
			<Box
				sx={{
					display: "flex",
					alignItems: "center",
					gap: "0.2rem",
					minWidth: 140,
				}}
			>
				<Tooltip title={countryCode ? "IP Links" : "IP Links (unknown country)"}>
					<IconButton
						onClick={handleClick}
						size="small"
						aria-controls={open ? "ip-menu" : undefined}
						aria-haspopup="true"
						aria-expanded={open ? "true" : undefined}
					>
						{countryCode ? (
							<Flag countryCode={countryCode} />
						) : (
							<PublicIcon fontSize={"small"} color={"primary"} />
						)}
					</IconButton>
				</Tooltip>
				{children ?? <Typography variant={"body2"}>{ipAddr}</Typography>}
			</Box>
			<Menu
				anchorEl={anchorEl}
				id="ip-menu"
				open={open}
				onClose={handleClose}
				onClick={handleClose}
				transformOrigin={{ horizontal: "left", vertical: "top" }}
				anchorOrigin={{ horizontal: "left", vertical: "bottom" }}
			>
				<IpLinksMenu ipAddr={ipAddr} countryCode={countryCode} onAction={handleClose} onFilterIp={onFilterIp} />
			</Menu>
		</>
	);
};

export const IpCell = React.memo(
	IpCellInner,
	(prev, next) =>
		prev.ipAddr === next.ipAddr &&
		prev.countryCode === next.countryCode &&
		prev.onFilterIp === next.onFilterIp &&
		prev.children === next.children,
);
