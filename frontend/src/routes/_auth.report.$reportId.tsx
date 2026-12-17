import { type Timestamp, timestampDate } from "@bufbuild/protobuf/wkt";
import { useQuery } from "@connectrpc/connect-query";
import AccountBalanceIcon from "@mui/icons-material/AccountBalance";
import GavelIcon from "@mui/icons-material/Gavel";
import InfoIcon from "@mui/icons-material/Info";
import ReportProblemIcon from "@mui/icons-material/ReportProblem";
import SendIcon from "@mui/icons-material/Send";
import VolumeOffIcon from "@mui/icons-material/VolumeOff";
import Avatar from "@mui/material/Avatar";
import Grid from "@mui/material/Grid";
import Link from "@mui/material/Link";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemAvatar from "@mui/material/ListItemAvatar";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import { useTheme } from "@mui/material/styles";
import Typography from "@mui/material/Typography";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { ContainerWithHeader } from "../component/ContainerWithHeader.tsx";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { ProfileInfoBox } from "../component/ProfileInfoBox.tsx";
import { ReportModPanel } from "../component/ReportModPanel.tsx";
import { ReportViewComponent } from "../component/ReportViewComponent.tsx";
import RouterLink from "../component/RouterLink.tsx";
import { SteamIDList } from "../component/SteamIDList.tsx";
import { useAuth } from "../hooks/useAuth.ts";
import { AppealState, BanReason, BanType } from "../rpc/ban/v1/ban_pb.ts";
import { getBanByReportID } from "../rpc/ban/v1/ban-BanService_connectquery.ts";
import { ReportStatus } from "../rpc/ban/v1/report_pb.ts";
import { report } from "../rpc/ban/v1/report-ReportService_connectquery.ts";
import { getDemo } from "../rpc/demo/v1/demo-DemoService_connectquery.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { avatarHashToURL, reportStatusColour, reportStatusString } from "../util/strings.ts";
import { renderTimeDistance, renderTimestamp } from "../util/time.ts";

export const Route = createFileRoute("/_auth/report/$reportId")({
	component: ReportView,
	head: ({ match }) => ({
		meta: match.context.meta({
			title: `Report #${match.params.reportId}`,
			description: "Player report details.",
		}),
	}),
});

function ReportView() {
	const { reportId } = Route.useParams();
	const { appInfo } = Route.useRouteContext();
	const { hasPermission } = useAuth();
	const theme = useTheme();
	const navigate = useNavigate();

	const { data: reportResp, isLoading: isLoadingReport } = useQuery(report, { reportId: Number(reportId) });

	const { data: demoResp, isLoading: isLoadingDemo } = useQuery(
		getDemo,
		{
			demoId: Number(reportResp?.report?.report?.demoId),
		},
		{ enabled: Boolean(reportResp?.report?.report?.demoId) },
	);

	const { data: banResp, isLoading: isLoadingBan } = useQuery(
		getBanByReportID,
		{ reportId: Number(reportId) },
		{ enabled: hasPermission(Permission.BAN_READ), retry: false },
	);

	const reportStatusView = useMemo(() => {
		return (
			<ContainerWithHeader title={"Report Status"} iconLeft={<AccountBalanceIcon />}>
				<Typography
					variant={"h4"}
					align={"center"}
					sx={{
						padding: 2,
						color: "#111111",

						backgroundColor: reportStatusColour(
							reportResp?.report?.report?.reportStatus ?? ReportStatus.OPENED_UNSPECIFIED,
							theme,
						),
					}}
				>
					{reportStatusString(reportResp?.report?.report?.reportStatus ?? ReportStatus.OPENED_UNSPECIFIED)}
				</Typography>
			</ContainerWithHeader>
		);
	}, [reportResp?.report?.report?.reportStatus, theme]);

	const otherOpenReports = reportResp?.otherOpenReports ?? [];

	if (isLoadingReport || isLoadingBan) {
		return <LoadingPlaceholder />;
	}
	if (!reportResp) {
		return null;
	}
	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12, md: 8 }}>
				{reportResp?.report && <ReportViewComponent report={reportResp?.report} assetURL={appInfo.assetUrl} />}
			</Grid>
			<Grid size={{ xs: 12, md: 4 }}>
				<div>
					<Grid container spacing={2}>
						<Grid size={{ xs: 12, md: 12 }}>
							{reportResp?.report?.report?.targetId && (
								<ProfileInfoBox steamId={reportResp?.report?.report?.targetId} />
							)}
						</Grid>
						{hasPermission(Permission.REPORT_ADMIN) && otherOpenReports.length > 0 && (
							<Grid size={{ xs: 12, md: 12 }}>
								<ContainerWithHeader
									title={`Other Open Reports (${otherOpenReports.length})`}
									iconLeft={<ReportProblemIcon />}
								>
									<List dense disablePadding>
										{otherOpenReports.map((other) => {
											const otherReport = other.report;
											if (!otherReport) {
												return null;
											}
											const details = [
												other.author?.name ? `by ${other.author.name}` : "",
												BanReason[otherReport.reason],
												renderTimestamp(otherReport.createdOn),
											]
												.filter(Boolean)
												.join(" · ");

											return (
												<ListItem key={otherReport.reportId} disablePadding>
													<ListItemButton
														component={RouterLink}
														to={`/report/${otherReport.reportId}`}
													>
														<ListItemText
															primary={`#${otherReport.reportId} · ${reportStatusString(otherReport.reportStatus)}`}
															secondary={details}
														/>
													</ListItemButton>
												</ListItem>
											);
										})}
									</List>
								</ContainerWithHeader>
							</Grid>
						)}
						{banResp?.ban && (
							<Grid size={{ xs: 12, md: 12 }}>
								<ContainerWithHeader
									title={banResp.ban.banType === BanType.BANNED ? "Banned" : "Muted"}
									iconLeft={
										banResp.ban.banType === BanType.BANNED ? <GavelIcon /> : <VolumeOffIcon />
									}
								>
									<List dense={true}>
										<ListItem>
											<ListItemText
												primary={"Reason"}
												secondary={BanReason[banResp.ban.reason]}
											/>
										</ListItem>
										{banResp.ban.reasonText !== "" && (
											<ListItem>
												<ListItemText primary={"Custom Reason"} secondary={banResp.ban.note} />
											</ListItem>
										)}
										<ListItem>
											<ListItemText primary={"Ban ID"} secondary={banResp.ban.banId} />
										</ListItem>
										{Number(banResp.ban.demoId) > 0 && !isLoadingDemo && (
											<ListItem>
												<ListItemText primary={"Demo"} secondary={demoResp?.demo?.title} />
											</ListItem>
										)}
										<ListItem>
											<ListItemText primary={"Note"} secondary={banResp.ban.note} />
										</ListItem>
										<ListItem>
											<ListItemText
												primary={"Evasion OK"}
												secondary={banResp.ban.evadeOk ? "Yes" : "No"}
											/>
										</ListItem>
										<ListItem>
											<ListItemText
												primary={"Appeal State"}
												secondary={AppealState[banResp.ban.appealState]}
											/>
										</ListItem>
										<ListItem>
											<ListItemText
												primary={"Creation Date"}
												secondary={renderTimestamp(banResp.ban.createdOn)}
											/>
										</ListItem>
										<ListItem>
											<ListItemText
												primary={"Valid Until Date"}
												secondary={renderTimestamp(banResp.ban.validUntil)}
											/>
										</ListItem>
										<ListItem>
											<ListItemText
												primary={"Expires"}
												secondary={renderTimeDistance(
													timestampDate(banResp.ban.validUntil as Timestamp),
													new Date(),
												)}
											/>
										</ListItem>
										<ListItem>
											<ListItemText
												primary={"Author"}
												secondary={
													<Link
														component={RouterLink}
														to={`/profile/${banResp.ban.sourceId}`}
													>
														{banResp.ban.sourcePersonaName}
													</Link>
												}
											/>
										</ListItem>
									</List>
								</ContainerWithHeader>
							</Grid>
						)}
						<Grid size={{ xs: 12, md: 12 }}>
							<SteamIDList steamId={reportResp?.report?.report?.targetId ?? ""} />
						</Grid>
						<Grid size={{ xs: 12, md: 12 }}>{reportStatusView}</Grid>
						<Grid size={{ xs: 12, md: 12 }}>
							<ContainerWithHeader title={"Report Details"} iconLeft={<InfoIcon />}>
								<List sx={{ width: "100%" }}>
									<ListItem
										sx={{
											"&:hover": {
												cursor: "pointer",
												backgroundColor: theme.palette.background.paper,
											},
										}}
										onClick={async () => {
											await navigate({
												to: `/profile/${reportResp?.report?.report?.sourceId}`,
											});
										}}
									>
										<ListItemAvatar>
											<Avatar src={avatarHashToURL(reportResp?.report?.author?.avatarHash)}>
												<SendIcon />
											</Avatar>
										</ListItemAvatar>
										<ListItemText
											primary={reportResp?.report?.author?.name ?? ""}
											secondary={"Author"}
										/>
									</ListItem>
									{reportResp?.report?.report?.reason && (
										<ListItem
											sx={{
												"&:hover": {
													cursor: "pointer",
													backgroundColor: theme.palette.background.paper,
												},
											}}
										>
											<ListItemText
												primary={"Reason"}
												secondary={BanReason[reportResp?.report?.report?.reason ?? 0]}
											/>
										</ListItem>
									)}
									{reportResp?.report?.report?.reason &&
										reportResp?.report?.report?.reasonText !== "" && (
											<ListItem
												sx={{
													"&:hover": {
														cursor: "pointer",
														backgroundColor: theme.palette.background.paper,
													},
												}}
											>
												<ListItemText
													primary={"Custom Reason"}
													secondary={reportResp?.report?.report?.reasonText ?? ""}
												/>
											</ListItem>
										)}
								</List>
							</ContainerWithHeader>
						</Grid>
						{hasPermission(Permission.REPORT_ADMIN) && (
							<Grid size={{ xs: 12, md: 12 }}>
								<ReportModPanel reportId={Number(reportId)} />
							</Grid>
						)}
					</Grid>
				</div>
			</Grid>
		</Grid>
	);
}
