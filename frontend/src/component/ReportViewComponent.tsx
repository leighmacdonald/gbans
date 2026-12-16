import { createConnectQueryKey, useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import DescriptionIcon from "@mui/icons-material/Description";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import LanIcon from "@mui/icons-material/Lan";
import MessageIcon from "@mui/icons-material/Message";
import QuickreplyIcon from "@mui/icons-material/Quickreply";
import ReportIcon from "@mui/icons-material/Report";
import VideocamIcon from "@mui/icons-material/Videocam";
import TabContext from "@mui/lab/TabContext";
import TabList from "@mui/lab/TabList";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonGroup from "@mui/material/ButtonGroup";
import Grid from "@mui/material/Grid";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import { useTheme } from "@mui/material/styles";
import Tab from "@mui/material/Tab";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { type JSX, type SyntheticEvent, useState } from "react";
import { z } from "zod/v4";
import { useAppForm } from "../contexts/formContext.tsx";
import { useAuth } from "../hooks/useAuth.ts";
import { useQuoteReply } from "../hooks/useQuoteReply.ts";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import { type ReportMessage, ReportService, type ReportWithAuthor } from "../rpc/ban/v1/report_pb.ts";
import { reportMessageCreate, reportMessages } from "../rpc/ban/v1/report-ReportService_connectquery.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { ContainerWithHeader } from "./ContainerWithHeader";
import { ContainerWithHeaderAndButtons } from "./ContainerWithHeaderAndButtons.tsx";
import { LoadingPlaceholder } from "./LoadingPlaceholder.tsx";
import { MarkDownRenderer } from "./MarkdownRenderer";
import { PlayerMessageContext } from "./PlayerMessageContext";
import { ReportMessageView } from "./ReportMessageView";
import { SourceBansList } from "./SourceBansList";
import { TabPanel } from "./TabPanel";
import { ChatTable } from "./table/ChatTable.tsx";
import { IPHistoryTable } from "./table/IPHistoryTable.tsx";

export const ReportViewComponent = ({
	report,
	assetURL,
}: {
	report: ReportWithAuthor;
	assetURL: string;
}): JSX.Element => {
	const theme = useTheme();
	const { sendError } = useUserFlashCtx();
	const [value, setValue] = useState<number>(0);
	const { hasPermission } = useAuth();
	const queryClient = useQueryClient();
	const transport = useTransport();

	const { data: messageData, isLoading: isLoadingMessages } = useQuery(
		reportMessages,
		{
			reportId: report?.report?.reportId,
		},
		{ enabled: Boolean(report?.report?.reportId) },
	);

	const handleChange = (_: SyntheticEvent, newValue: number) => {
		setValue(newValue);
	};

	const {
		editorRef: replyEditorRef,
		boxRef: replyBoxRef,
		onQuote,
	} = useQuoteReply((message: ReportMessage) => ({
		author: message.personaName,
		bodyMd: message.messageMd,
		reference: `#${message.reportMessageId}`,
		url: `/report/${message.reportId}#msg-${message.reportMessageId}`,
	}));

	const createMessageMutation = useMutation(reportMessageCreate, {
		onSuccess: (message) => {
			if (!message.reportMessage || !messageData) {
				return;
			}
			queryClient.setQueryData(
				createConnectQueryKey({
					schema: ReportService.method.reportMessages,
					transport,
					input: { reportId: report?.report?.reportId },
					cardinality: "finite",
				}),
				{
					...messageData,
					messages: [...messageData.messages, message.reportMessage],
				},
			);
			replyEditorRef.current?.setMarkdown("");
			form.reset();
		},
		onError: sendError,
	});

	const form = useAppForm({
		onSubmit: async ({ value }) => {
			return await createMessageMutation.mutateAsync({ ...value, reportId: report?.report?.reportId });
		},
		defaultValues: {
			bodyMd: "",
		},
	});
	if (!report.report) {
		return <LoadingPlaceholder />;
	}
	return (
		<Grid container>
			<Grid size={{ xs: 12 }}>
				<TabContext value={value}>
					<Stack spacing={2}>
						<ContainerWithHeader title={"Report Overview"} iconLeft={<ReportIcon />}>
							<Box
								sx={{
									borderBottom: 1,
									borderColor: "divider",
									backgroundColor: theme.palette.background.paper,
								}}
							>
								<TabList
									variant="scrollable"
									scrollButtons="auto"
									allowScrollButtonsMobile
									onChange={handleChange}
									aria-label="ReportCreatePage detail tabs"
								>
									<Tab label="Description" icon={<DescriptionIcon />} iconPosition={"start"} />
									{hasPermission(Permission.REPORT_ADMIN) && (
										<Tab label={`Chat Logs`} icon={<MessageIcon />} iconPosition={"start"} />
									)}
									{hasPermission(Permission.REPORT_ADMIN) && (
										<Tab label={`Connections`} icon={<LanIcon />} iconPosition={"start"} />
									)}
								</TabList>
							</Box>

							<TabPanel value={value} index={0}>
								{report && (
									<Box sx={{ minHeight: 300 }}>
										<MarkDownRenderer bodyMd={report.report.description} assetURL={assetURL} />
									</Box>
								)}
							</TabPanel>

							<TabPanel value={value} index={1}>
								<Box sx={{ minHeight: 300 }}>
									<ChatTable steamId={report.report.targetId} />
								</Box>
							</TabPanel>
							<TabPanel value={value} index={2}>
								<Box sx={{ minHeight: 300 }}>
									<IPHistoryTable steamId={report.report.targetId} />
								</Box>
							</TabPanel>
						</ContainerWithHeader>
						{report.report?.demoId > 0 && (
							<ContainerWithHeaderAndButtons
								title={`Demo Details: ${report.report.demoId}`}
								iconLeft={<VideocamIcon />}
								buttons={[
									<Button
										variant={"contained"}
										fullWidth
										key={"demoDownload"}
										startIcon={<FileDownloadIcon />}
										component={Link}
										href={`/asset/${report.report.demoId}`}
										color={"success"}
									>
										Download
									</Button>,
								]}
							>
								<Grid container>
									{/*<Grid size={{ xs: 4 }}>*/}
									{/*    <Typography>Map:&nbsp;{report.demo.map_name}</Typography>*/}
									{/*</Grid>*/}
									{/*<Grid size={{ xs: 4 }}>*/}
									{/*    <Typography>Server:&nbsp;{report.demo.server_name_short}</Typography>*/}
									{/*</Grid>*/}
									<Grid size={{ xs: 6, sm: 2 }}>
										<Typography>Tick:&nbsp;{report.report.demoTick}</Typography>
									</Grid>
									<Grid size={{ xs: 6, sm: 2 }}>
										<Typography>ID:&nbsp;{report.report.demoId}</Typography>
									</Grid>
								</Grid>
							</ContainerWithHeaderAndButtons>
						)}

						{Number(report.report.personMessageId) > 0 && (
							<ContainerWithHeader title={"Message Context"} iconLeft={<QuickreplyIcon />}>
								<PlayerMessageContext playerMessageId={report.report.personMessageId} padding={4} />
							</ContainerWithHeader>
						)}

						{hasPermission(Permission.REPORT_ADMIN) && (
							<SourceBansList steamId={report.report.sourceId} isReporter={true} />
						)}

						{hasPermission(Permission.REPORT_ADMIN) && (
							<SourceBansList steamId={report.report.targetId} isReporter={false} />
						)}

						{!isLoadingMessages &&
							messageData?.messages &&
							messageData.messages.map((m) => (
								<ReportMessageView
									message={m}
									key={`report-msg-${m.reportMessageId}`}
									assetURL={assetURL}
									onQuote={onQuote}
								/>
							))}
						<Paper elevation={1} ref={replyBoxRef} id={"report-reply-editor"}>
							<Box sx={{ padding: 2 }}>
								<form
									onSubmit={async (e) => {
										e.preventDefault();
										e.stopPropagation();
										await form.handleSubmit();
									}}
								>
									<Grid container spacing={2}>
										<Grid size={{ xs: 12 }}>
											<form.AppField
												name={"bodyMd"}
												validators={{
													onChange: z.string().min(2).max(50_000, "Maximum 50000 characters"),
												}}
												children={(field) => {
													return (
														<field.MarkdownField
															label={"Message"}
															editorRef={replyEditorRef}
														/>
													);
												}}
											/>
										</Grid>
										<Grid size={{ xs: 12 }}>
											<form.AppForm>
												<ButtonGroup>
													<form.ResetButton />
													<form.SubmitButton />
												</ButtonGroup>
											</form.AppForm>
										</Grid>
									</Grid>
								</form>
							</Box>
						</Paper>
					</Stack>
				</TabContext>
			</Grid>
		</Grid>
	);
};
