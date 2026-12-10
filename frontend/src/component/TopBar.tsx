import { useQuery } from "@connectrpc/connect-query";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import ArticleIcon from "@mui/icons-material/Article";
import BarChartIcon from "@mui/icons-material/BarChart";
import CellTowerIcon from "@mui/icons-material/CellTower";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import DashboardIcon from "@mui/icons-material/Dashboard";
import DeveloperBoardIcon from "@mui/icons-material/DeveloperBoard";
import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import ExitToAppIcon from "@mui/icons-material/ExitToApp";
import ForumIcon from "@mui/icons-material/Forum";
import GroupAddIcon from "@mui/icons-material/GroupAdd";
import HowToVoteIcon from "@mui/icons-material/HowToVote";
import LightModeIcon from "@mui/icons-material/LightMode";
import ListIcon from "@mui/icons-material/List";
import LiveHelpIcon from "@mui/icons-material/LiveHelp";
import MailIcon from "@mui/icons-material/Mail";
import MapIcon from "@mui/icons-material/Map";
import MenuIcon from "@mui/icons-material/Menu";
import MonitorHeartIcon from "@mui/icons-material/MonitorHeart";
import NewspaperIcon from "@mui/icons-material/Newspaper";
import NoAccountsIcon from "@mui/icons-material/NoAccounts";
import PersonSearchIcon from "@mui/icons-material/PersonSearch";
import ReportIcon from "@mui/icons-material/Report";
import SettingsIcon from "@mui/icons-material/Settings";
import SpeedIcon from "@mui/icons-material/Speed";
import SportsMmaIcon from "@mui/icons-material/SportsMma";
import StorageIcon from "@mui/icons-material/Storage";
import SubjectIcon from "@mui/icons-material/Subject";
import SupportIcon from "@mui/icons-material/Support";
import TimelineIcon from "@mui/icons-material/Timeline";
import WifiFindIcon from "@mui/icons-material/WifiFind";
import WifiOffIcon from "@mui/icons-material/WifiOff";
import WorkspacePremiumIcon from "@mui/icons-material/WorkspacePremium";
import AppBar from "@mui/material/AppBar";
import Avatar from "@mui/material/Avatar";
import Badge from "@mui/material/Badge";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Container from "@mui/material/Container";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import { useTheme } from "@mui/material/styles";
import Toolbar from "@mui/material/Toolbar";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useNavigate } from "@tanstack/react-router";
import { type MenuItemData, NestedDropdown } from "mui-nested-menu";
import { type JSX, type MouseEvent, useCallback, useMemo, useState } from "react";
import { useAuth } from "../hooks/useAuth.ts";
import { useColourModeCtx } from "../hooks/useColourModeCtx.ts";
import steamLogo from "../icons/steam_login_sm.png";
import type { InfoResponse } from "../rpc/config/v1/config_pb.ts";
import type { UserNotification } from "../rpc/notification/v1/notification_pb.ts";
import { notifications } from "../rpc/notification/v1/notification-NotificationService_connectquery.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { tf2Fonts } from "../theme";
import { generateOIDCLink } from "../util/auth/generateOIDCLink.ts";
import { avatarHashToURL } from "../util/strings.ts";
import RouterLink from "./RouterLink.tsx";
import { VCenterBox } from "./VCenterBox.tsx";

interface menuRoute {
	to: string;
	text: string;
	icon: JSX.Element;
	children?: menuRoute[];
}

export const TopBar = ({ appInfo }: { appInfo: InfoResponse }) => {
	const { profile, hasPermission, isAuthenticated } = useAuth();

	const { data: notificationList, isLoading } = useQuery(
		notifications,
		{},
		{
			refetchInterval: 60 * 1000,
			refetchIntervalInBackground: true,
			refetchOnWindowFocus: true,
			enabled: isAuthenticated,
		},
	);

	const theme = useTheme();
	const colourMode = useColourModeCtx();
	const navigate = useNavigate();

	const [anchorElNav, setAnchorElNav] = useState<null | HTMLElement>(null);

	const [anchorElStats, setAnchorElStats] = useState<null | HTMLElement>(null);

	const [anchorElUser, setAnchorElUser] = useState<null | HTMLElement>(null);

	const handleOpenNavMenu = (event: MouseEvent<HTMLElement>) => {
		setAnchorElNav(event.currentTarget);
	};

	const handleOpenUserMenu = (event: MouseEvent<HTMLElement>) => {
		setAnchorElUser(event.currentTarget);
	};

	const handleCloseNavMenu = () => {
		setAnchorElNav(null);
	};

	const handleOpenStatsMenu = (event: MouseEvent<HTMLElement>) => {
		setAnchorElStats(event.currentTarget);
	};

	const handleCloseStatsMenu = () => {
		setAnchorElStats(null);
	};

	const closeAllMenus = useCallback(() => {
		setAnchorElNav(null);
		setAnchorElStats(null);
		setAnchorElUser(null);
	}, []);

	const handleCloseUserMenu = () => {
		setAnchorElUser(null);
	};

	const colourOpts = useMemo(() => {
		return { color: theme.palette.primary.dark };
	}, [theme.palette.primary.dark]);

	const topColourOpts = useMemo(() => {
		return {
			color: theme.palette.mode === "dark" ? theme.palette.primary.contrastText : theme.palette.common.black,
		};
	}, [theme.palette.mode, theme.palette.primary.contrastText, theme.palette.common.black]);

	const menuItems: menuRoute[] = useMemo(() => {
		const items: menuRoute[] = [
			{
				to: "/",
				text: "Dashboard",
				icon: <DashboardIcon color={"primary"} sx={topColourOpts} />,
			},
		];
		if (appInfo.serversEnabled && profile.banId <= 0) {
			items.push({
				to: "/servers",
				text: "Servers",
				icon: <StorageIcon sx={topColourOpts} />,
			});
		}
		if (appInfo.statsEnabled) {
			const statsChildren: menuRoute[] = [
				{
					to: "/stats",
					text: "Game Stats",
					icon: <BarChartIcon color={"primary"} sx={colourOpts} />,
				},
				{
					to: "/leaders",
					text: "Leaders",
					icon: <EmojiEventsIcon color={"primary"} sx={colourOpts} />,
				},
				// The awards page is only routable while the global toggle is on.
				...(appInfo.awardsEnabled
					? [
							{
								to: "/awards",
								text: "Awards",
								icon: <WorkspacePremiumIcon color={"primary"} sx={colourOpts} />,
							},
						]
					: []),
				{
					to: "/maps",
					text: "Map Stats",
					icon: <MapIcon color={"primary"} sx={colourOpts} />,
				},
			];
			if (hasPermission(Permission.BAN_CREATE)) {
				statsChildren.push({
					to: "/matches",
					text: "Matches",
					icon: <TimelineIcon color={"primary"} sx={colourOpts} />,
				});
			}
			if (appInfo.mgeEnabled) {
				statsChildren.push({
					to: "/mge",
					text: "MGE Rankings",
					icon: <SportsMmaIcon color={"primary"} sx={colourOpts} />,
				});
			}
			if (appInfo.speedrunsEnabled && hasPermission(Permission.SPEEDRUN_READ)) {
				statsChildren.push({
					to: "/speedruns",
					text: "1KU Speedruns",
					icon: <SpeedIcon color={"primary"} sx={colourOpts} />,
				});
			}
			items.push({
				to: "/stats",
				text: "Stats",
				icon: <BarChartIcon sx={topColourOpts} />,
				children: statsChildren,
			});
		}
		if (appInfo.forumsEnabled) {
			items.push({
				to: "/forums",
				text: "Forums",
				icon: <ForumIcon sx={topColourOpts} />,
			});
		}
		if (appInfo.wikiEnabled) {
			items.push({
				to: "/wiki",
				text: "Wiki",
				icon: <ArticleIcon sx={topColourOpts} />,
			});
		}
		if (appInfo.reportsEnabled) {
			if (profile.banId <= 0) {
				items.push({
					to: "/report",
					text: "Report",
					icon: <ReportIcon sx={topColourOpts} />,
				});
			}
			if (profile.banId > 0) {
				items.push({
					to: `/ban/${profile.banId}`,
					text: "Appeal",
					icon: <SupportIcon sx={topColourOpts} />,
				});
			}
		}
		return items;
	}, [
		appInfo.awardsEnabled,
		appInfo.forumsEnabled,
		appInfo.mgeEnabled,
		appInfo.reportsEnabled,
		appInfo.serversEnabled,
		appInfo.speedrunsEnabled,
		appInfo.statsEnabled,
		appInfo.wikiEnabled,
		profile.banId,
		colourOpts,
		hasPermission,
		topColourOpts,
	]);

	const userItems: menuRoute[] = useMemo(() => {
		const items = [
			{
				to: `/profile/${profile.steamId}`,
				text: "Profile",
				icon: <AccountCircleIcon sx={colourOpts} />,
			},
			{
				to: "/settings",
				text: "Settings",
				icon: <SettingsIcon sx={colourOpts} />,
			},
		];
		if (appInfo.statsEnabled) {
			items.push({
				to: `/matches/${profile.steamId}`,
				text: "Match History",
				icon: <TimelineIcon sx={colourOpts} />,
			});
		}
		items.push({
			to: "/logout",
			text: "Logout",
			icon: <ExitToAppIcon sx={colourOpts} />,
		});
		return items;
	}, [colourOpts, profile.steamId, appInfo]);

	// @ts-expect-error label defined as string
	const adminItems: MenuItemData = useMemo(() => {
		const onClickHandler = (href: string) => {
			return async () => {
				await navigate({ to: href });
			};
		};

		const items = [];

		if (hasPermission(Permission.WORDFILTER_READ)) {
			items.push({
				leftIcon: <SubjectIcon sx={colourOpts} />,
				label: "Filtered Words",
				callback: onClickHandler("/admin/filters"),
			});
		}

		if (hasPermission(Permission.BAN_WRITE)) {
			items.push({
				leftIcon: <NoAccountsIcon sx={colourOpts} />,
				label: "Bans",
				callback: onClickHandler("/admin/bans"),
			});
		}
		if (hasPermission(Permission.REPORT_WRITE)) {
			items.push({
				leftIcon: <ReportIcon sx={colourOpts} />,
				label: "Reports",
				callback: onClickHandler("/admin/reports"),
			});
		}
		if (hasPermission(Permission.APPEAL_WRITE)) {
			items.push({
				leftIcon: <LiveHelpIcon sx={colourOpts} />,
				label: "Ban Appeals",
				callback: onClickHandler("/admin/appeals"),
			});
		}
		if (hasPermission(Permission.NEWS_WRITE)) {
			items.push({
				label: "News",
				leftIcon: <NewspaperIcon sx={colourOpts} />,
				callback: onClickHandler("/admin/news"),
			});
		}
		if (hasPermission(Permission.NETWORK_READ)) {
			items.push({
				leftIcon: <WifiFindIcon sx={colourOpts} />,
				label: "Find Players By IP",
				callback: onClickHandler("/admin/network/playersbyip"),
			});
		}
		if (hasPermission(Permission.NETWORK_READ)) {
			items.push({
				leftIcon: <CellTowerIcon sx={colourOpts} />,
				label: "IP Info",
				callback: onClickHandler("/admin/network/ipinfo"),
			});
		}
		if (hasPermission(Permission.BLOCKLIST_READ)) {
			items.push({
				leftIcon: <WifiOffIcon sx={colourOpts} />,
				label: "CIDR/IP Blocklist",
				callback: onClickHandler("/admin/network/cidrblocks"),
			});
		}
		if (hasPermission(Permission.CONTEST_ADMIN)) {
			items.push({
				leftIcon: <EmojiEventsIcon sx={colourOpts} />,
				label: "Contests",
				callback: onClickHandler("/admin/contests"),
			});
		}
		if (hasPermission(Permission.PERSON_READ)) {
			items.push({
				leftIcon: <PersonSearchIcon sx={colourOpts} />,
				label: "People",
				callback: onClickHandler("/admin/people"),
			});
		}
		if (hasPermission(Permission.ROLE_READ)) {
			items.push({
				leftIcon: <GroupAddIcon sx={colourOpts} />,
				label: "Roles",
				callback: onClickHandler("/admin/roles"),
			});
		}
		if (hasPermission(Permission.VOTE_READ)) {
			items.push({
				leftIcon: <HowToVoteIcon sx={colourOpts} />,
				label: "Vote History",
				callback: onClickHandler("/admin/votes"),
			});
		}
		if (hasPermission(Permission.ANTICHEAT_READ)) {
			items.push({
				leftIcon: <DeveloperBoardIcon sx={colourOpts} />,
				label: "Anticheat Logs",
				callback: onClickHandler("/admin/anticheat"),
			});
		}
		if (hasPermission(Permission.SERVER_WRITE)) {
			items.push({
				leftIcon: <SettingsIcon sx={colourOpts} />,
				label: "Servers",
				callback: onClickHandler("/admin/servers"),
			});
		}
		if (hasPermission(Permission.SERVER_READ)) {
			items.push({
				leftIcon: <ListIcon sx={colourOpts} />,
				label: "Server Logs",
				callback: onClickHandler("/admin/serverlogs"),
			});
			items.push({
				leftIcon: <MonitorHeartIcon sx={colourOpts} />,
				label: "System Health",
				callback: onClickHandler("/admin/health"),
			});
		}
		if (hasPermission(Permission.CONFIG_WRITE)) {
			items.push({
				leftIcon: <DeveloperBoardIcon sx={colourOpts} />,
				label: "System Settings",
				callback: onClickHandler("/admin/settings"),
			});
		}
		return {
			label: <SettingsIcon />,
			items: items,
		};
	}, [colourOpts, navigate, hasPermission]);

	const renderLinkedMenuItem = useCallback(
		(text: string, route: string, icon: JSX.Element, nested = false) => (
			<MenuItem
				component={RouterLink}
				to={route}
				onClick={closeAllMenus}
				key={route + text}
				sx={nested ? { pl: 6 } : undefined}
			>
				<ListItemIcon>{icon}</ListItemIcon>
				<ListItemText primary={text} />
			</MenuItem>
		),
		[closeAllMenus],
	);

	const themeIcon = useMemo(() => {
		const color = theme.palette.mode === "light" ? "#6b6220" : "#ada03a";
		return theme.palette.mode === "light" ? <DarkModeIcon sx={{ color }} /> : <LightModeIcon sx={{ color }} />;
	}, [theme.palette.mode]);

	return (
		<>
			<AppBar enableColorOnDark>
				<Container maxWidth="xl">
					<Toolbar disableGutters variant="dense">
						<Typography
							variant="h6"
							noWrap
							component="div"
							sx={{
								mr: 2,
								display: { xs: "none", md: "flex" },
								...tf2Fonts,
							}}
						>
							{appInfo.siteName}
						</Typography>

						<Box
							sx={{
								flexGrow: 1,
								display: { xs: "flex", md: "none" },
							}}
						>
							<IconButton
								size="large"
								aria-label="account of current user"
								aria-controls="menu-appbar"
								aria-haspopup="true"
								onClick={handleOpenNavMenu}
							>
								<MenuIcon />
							</IconButton>
							<Menu
								id="menu-appbar"
								anchorEl={anchorElNav}
								anchorOrigin={{
									vertical: "bottom",
									horizontal: "left",
								}}
								keepMounted
								transformOrigin={{
									vertical: "top",
									horizontal: "left",
								}}
								open={Boolean(anchorElNav)}
								onClose={handleCloseNavMenu}
								sx={{
									display: { xs: "block", md: "none" },
								}}
							>
								{menuItems.map((value) => {
									return (
										<Box key={value.to + value.text}>
											{renderLinkedMenuItem(value.text, value.to, value.icon)}
											{(value.children ?? []).map((child) =>
												renderLinkedMenuItem(child.text, child.to, child.icon, true),
											)}
										</Box>
									);
								})}
							</Menu>
						</Box>
						<Typography
							variant="h6"
							noWrap
							component="div"
							sx={{
								flexGrow: 1,
								display: { xs: "flex", md: "none" },
							}}
						>
							{appInfo.siteName}
						</Typography>
						<Box
							sx={{
								flexGrow: 1,
								display: { xs: "none", md: "flex" },
								alignItems: "center",
							}}
						>
							{menuItems.map((value) => {
								if (value.children && value.children.length > 0) {
									return (
										<Box key={value.to + value.text}>
											<Button
												key={value.to + value.text}
												startIcon={value.icon}
												endIcon={<ArrowDropDownIcon />}
												aria-haspopup="true"
												aria-expanded={Boolean(anchorElStats)}
												aria-controls="menu-stats"
												onClick={handleOpenStatsMenu}
												variant="text"
												color="inherit"
												sx={{ textTransform: "none", mx: 0.5 }}
											>
												{value.text}
											</Button>
											<Menu
												id="menu-stats"
												anchorEl={anchorElStats}
												anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
												transformOrigin={{ vertical: "top", horizontal: "left" }}
												open={Boolean(anchorElStats)}
												onClose={handleCloseStatsMenu}
											>
												{value.children.map((child) =>
													renderLinkedMenuItem(child.text, child.to, child.icon),
												)}
											</Menu>
										</Box>
									);
								}
								return (
									<Button
										component={RouterLink}
										to={value.to}
										key={value.to + value.text}
										startIcon={value.icon}
										onClick={closeAllMenus}
										variant="text"
										color="inherit"
										sx={{ textTransform: "none", mx: 0.5 }}
									>
										{value.text}
									</Button>
								);
							})}
						</Box>

						<Box sx={{ flexGrow: 0 }}>
							<Stack direction={"row"} spacing={1}>
								<Tooltip title="Toggle BLU/RED mode">
									<IconButton onClick={colourMode.toggleColorMode}>{themeIcon}</IconButton>
								</Tooltip>

								{hasPermission(Permission.NOTIFICATIONS) && (
									<IconButton component={RouterLink} to={"/notifications"} color={"inherit"}>
										<Badge
											color={"success"}
											badgeContent={
												isLoading
													? "..."
													: (notificationList?.notifications ?? []).filter(
															(n: UserNotification) => !n.read,
														).length
											}
										>
											<MailIcon />
										</Badge>
									</IconButton>
								)}

								{!isAuthenticated() && (
									<Tooltip title="Steam Login">
										<Button
											component={Link}
											href={generateOIDCLink()}
											variant={"text"}
											sx={{ backgroundColor: "inherit" }}
										>
											<img src={steamLogo} alt={"Steam Login"} />
										</Button>
									</Tooltip>
								)}
								{adminItems?.items && adminItems.items.length > 0 && (
									<VCenterBox>
										<NestedDropdown
											menuItemsData={adminItems}
											MenuProps={{
												elevation: 0,
											}}
											ButtonProps={{
												sx: { color: "inherit" },
												variant: "text",
											}}
										/>
									</VCenterBox>
								)}

								{isAuthenticated() && (
									<>
										<Tooltip title="User Settings">
											<IconButton onClick={handleOpenUserMenu} sx={{ p: 0 }}>
												<Avatar alt={profile.name} src={avatarHashToURL(profile.avatarHash)} />
											</IconButton>
										</Tooltip>
										<Menu
											sx={{ mt: "45px" }}
											id="menu-appbar"
											anchorEl={anchorElUser}
											anchorOrigin={{
												vertical: "top",
												horizontal: "right",
											}}
											keepMounted
											transformOrigin={{
												vertical: "top",
												horizontal: "right",
											}}
											open={Boolean(anchorElUser)}
											onClose={handleCloseUserMenu}
										>
											{userItems.map((value) => {
												return renderLinkedMenuItem(value.text, value.to, value.icon);
											})}
										</Menu>
									</>
								)}
							</Stack>
						</Box>
					</Toolbar>
				</Container>
			</AppBar>
			<div style={{ padding: 24 }}></div>
		</>
	);
};
