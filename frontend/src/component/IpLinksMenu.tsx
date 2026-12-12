import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DnsIcon from "@mui/icons-material/Dns";
import FilterListIcon from "@mui/icons-material/FilterList";
import WifiFindIcon from "@mui/icons-material/WifiFind";
import Box from "@mui/material/Box";
import ListItemIcon from "@mui/material/ListItemIcon";
import MenuItem from "@mui/material/MenuItem";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import { useAuth } from "../hooks/useAuth.ts";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { Flag } from "./Flag.tsx";
import { MenuItemLink } from "./MenuItemLink.tsx";

interface IpLinksMenuProps {
	ipAddr: string;
	countryCode?: string;
	// Called after a non-navigation item is activated, so the caller can close its menu.
	onAction: () => void;
	// When provided, a "filter to this ip" entry is added. Tables with an ip
	// column filter use this to narrow their own rows.
	onFilterIp?: (ipAddr: string) => void;
}

export const IpLinksMenu = ({ ipAddr, countryCode, onAction, onFilterIp }: IpLinksMenuProps) => {
	const { hasPermission } = useAuth();
	const { sendFlash } = useUserFlashCtx();

	const copyIp = () => {
		void navigator.clipboard.writeText(ipAddr).then(() => {
			sendFlash("success", `Copied to clipboard: ${ipAddr}`);
		});
		onAction();
	};

	const items: ReactNode[] = [];

	if (onFilterIp) {
		items.push(
			<MenuItem key={10} onClick={() => onFilterIp(ipAddr)}>
				<ListItemIcon>
					<FilterListIcon fontSize="small" color={"primary"} />
				</ListItemIcon>
				Filter to this IP
			</MenuItem>,
		);
	}

	if (hasPermission(Permission.NETWORK_READ)) {
		items.push(
			<MenuItemLink key={20} to={"/admin/network/ipInfo"} search={{ ip: ipAddr }}>
				<ListItemIcon>
					<DnsIcon fontSize="small" color={"primary"} />
				</ListItemIcon>
				IP Information
			</MenuItemLink>,
			<MenuItemLink
				key={30}
				to={"/admin/network/playersbyip"}
				search={{ columnFilters: [{ id: "ipAddr", value: [ipAddr] }] }}
			>
				<ListItemIcon>
					<WifiFindIcon fontSize="small" color={"primary"} />
				</ListItemIcon>
				Connection History
			</MenuItemLink>,
		);
	}

	items.push(
		<MenuItem onClick={copyIp} key={40}>
			<ListItemIcon>
				<ContentCopyIcon fontSize="small" color={"primary"} />
			</ListItemIcon>
			Copy IP
		</MenuItem>,
	);

	return (
		<>
			<Box
				sx={{
					display: "flex",
					alignItems: "center",
					padding: 2,
					gap: 1,
					backgroundColor: "primary.main",
					color: "primary.contrastText",
				}}
			>
				<Flag countryCode={countryCode ?? ""} />
				<Typography
					sx={{
						fontWeight: 700,
					}}
				>
					{ipAddr}
				</Typography>
			</Box>
			{items}
		</>
	);
};
