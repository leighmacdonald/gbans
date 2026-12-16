import Button from "@mui/material/Button";
import type { ReactNode } from "react";

type TabButtonProps<Tabs> = {
	label: string;
	tab: Tabs;
	onClick: (tab: Tabs) => void;
	currentTab: Tabs;
	icon: ReactNode;
};

export const TabButton = <Tabs,>({ currentTab, tab, label, onClick, icon }: TabButtonProps<Tabs>) => {
	return (
		<Button
			color={currentTab === tab ? "secondary" : "primary"}
			onClick={() => onClick(tab)}
			variant={"contained"}
			startIcon={icon}
			title={label}
			sx={{
				justifyContent: "flex-start",
				width: "100%",
				whiteSpace: "nowrap",
			}}
		>
			{label}
		</Button>
	);
};
