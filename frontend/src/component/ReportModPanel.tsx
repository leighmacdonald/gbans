import { createConnectQueryKey, useMutation, useQuery, useTransport } from "@connectrpc/connect-query";
import NiceModal from "@ebay/nice-modal-react";
import AutoFixNormalIcon from "@mui/icons-material/AutoFixNormal";
import GavelIcon from "@mui/icons-material/Gavel";
import Button from "@mui/material/Button";
import ButtonGroup from "@mui/material/ButtonGroup";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useAppForm } from "../contexts/formContext.tsx";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import { ReportStatus } from "../rpc/ban/v1/report_pb.ts";
import { report, reportMessages, reportStatusEdit } from "../rpc/ban/v1/report-ReportService_connectquery.ts";
import { enumValues } from "../util/lists.ts";
import { toTitleCase } from "../util/strings.ts";
import { ContainerWithHeader } from "./ContainerWithHeader";
import { ErrorDetails } from "./ErrorDetails.tsx";
import { LoadingPlaceholder } from "./LoadingPlaceholder.tsx";
import { BanCreateModal } from "./modal/BanCreateModal.tsx";

const isClosedStatus = (status: ReportStatus) =>
	status === ReportStatus.CLOSED_WITHOUT_ACTION || status === ReportStatus.CLOSED_WITH_ACTION;

export const ReportModPanel = ({ reportId }: { reportId: number }) => {
	const queryClient = useQueryClient();
	const transport = useTransport();
	const theme = useTheme();
	const compact = useMediaQuery(theme.breakpoints.down("sm"));
	const { sendFlash, sendError } = useUserFlashCtx();
	const { data: reportResponse, isLoading, isError, error } = useQuery(report, { reportId });
	const otherOpenReports = reportResponse?.otherOpenReports ?? [];

	const stateMutation = useMutation(reportStatusEdit, {
		onSuccess: async (_, request) => {
			const nextStatus = request.reportStatus ?? ReportStatus.OPENED_UNSPECIFIED;
			const updatedReportId = request.reportId ?? reportId;
			const parts = [
				`State changed from ${
					ReportStatus[reportResponse?.report?.report?.reportStatus ?? ReportStatus.OPENED_UNSPECIFIED]
				} => ${ReportStatus[nextStatus]}`,
			];
			if (request.closeOtherOpenReports) {
				parts.push("Other open reports were closed with the same status");
			}
			sendFlash("success", parts.join(". "));

			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: createConnectQueryKey({
						schema: report,
						cardinality: "finite",
						transport,
						input: { reportId: updatedReportId },
					}),
				}),
				queryClient.invalidateQueries({
					queryKey: createConnectQueryKey({
						schema: reportMessages,
						cardinality: "finite",
						transport,
						input: { reportId: updatedReportId },
					}),
				}),
			]);
		},
		onError: sendError,
	});

	const onBan = useCallback(async () => {
		if (!reportResponse?.report) {
			return;
		}

		try {
			const banRecord = await NiceModal.show(BanCreateModal, {
				reportId: Number(reportResponse?.report.report?.reportId),
				steamId: reportResponse?.report.subject?.steamId,
			});
			queryClient.setQueryData(["ban", { targetId: reportResponse.report.report?.targetId }], banRecord);
			stateMutation.mutate({});
		} catch (e) {
			sendFlash("error", `Failed to ban: ${e}`);
		}
	}, [queryClient, sendFlash, stateMutation.mutate, reportResponse?.report]);

	const form = useAppForm({
		onSubmit: async ({ value }) => {
			const currentStatus = reportResponse?.report?.report?.reportStatus ?? ReportStatus.OPENED_UNSPECIFIED;
			const closeOtherOpenReports =
				value.closeOtherOpenReports && otherOpenReports.length > 0 && isClosedStatus(value.reportStatus);
			if (value.reportStatus === currentStatus && !closeOtherOpenReports) {
				return;
			}
			stateMutation.mutate({
				reportId,
				reportStatus: value.reportStatus,
				closeOtherOpenReports,
				otherReportsMessage: closeOtherOpenReports ? value.otherReportsMessage.trim() : "",
			});
		},

		defaultValues: {
			reportStatus: reportResponse?.report?.report?.reportStatus ?? ReportStatus.OPENED_UNSPECIFIED,
			closeOtherOpenReports: false,
			otherReportsMessage: "",
		},
	});

	if (isLoading) {
		return <LoadingPlaceholder />;
	}

	if (isError) {
		return <ErrorDetails error={error} />;
	}

	return (
		<form
			onSubmit={async (e) => {
				e.preventDefault();
				e.stopPropagation();
				await form.handleSubmit();
			}}
		>
			<ContainerWithHeader title={"Resolve Report"} iconLeft={<AutoFixNormalIcon />}>
				<List>
					<ListItem>
						<Stack sx={{ width: "100%" }} spacing={2}>
							<form.AppField
								name={"reportStatus"}
								children={(field) => {
									return (
										<field.SelectReportStatusField
											label={"Report State"}
											items={enumValues(ReportStatus)}
											renderItem={(i) => {
												return (
													<MenuItem key={i} value={i}>
														{toTitleCase(ReportStatus[i])}
													</MenuItem>
												);
											}}
										/>
									);
								}}
							/>
							<form.Subscribe
								selector={(state) =>
									[state.values.reportStatus, state.values.closeOtherOpenReports] as const
								}
							>
								{([selectedStatus, closeOtherOpenReports]) => {
									if (!isClosedStatus(selectedStatus) || otherOpenReports.length === 0) {
										return null;
									}
									return (
										<>
											<form.AppField
												name={"closeOtherOpenReports"}
												children={(field) => {
													return (
														<field.CheckboxField
															label={"Close other open reports"}
															helperText={`Close all ${otherOpenReports.length} other open report${
																otherOpenReports.length === 1 ? "" : "s"
															} against this player with the same status`}
														/>
													);
												}}
											/>
											{closeOtherOpenReports && (
												<form.AppField
													name={"otherReportsMessage"}
													children={(field) => {
														return (
															<field.TextField
																label={"Message to other reports (optional)"}
																multiline
																minRows={3}
																placeholder={
																	"Optional reply added to each other open report. A default message is used if left empty."
																}
															/>
														);
													}}
												/>
											)}
										</>
									);
								}}
							</form.Subscribe>
							<form.AppForm>
								<ButtonGroup fullWidth orientation={compact ? "vertical" : "horizontal"}>
									{report && (
										<Button
											variant={"contained"}
											color={"error"}
											startIcon={<GavelIcon />}
											onClick={onBan}
										>
											Ban Player
										</Button>
									)}
									<form.SubmitButton label={"Set State"} />
								</ButtonGroup>
							</form.AppForm>
						</Stack>
					</ListItem>
				</List>
			</ContainerWithHeader>
		</form>
	);
};
