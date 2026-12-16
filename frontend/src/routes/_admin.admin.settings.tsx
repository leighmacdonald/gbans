/** biome-ignore-all lint/correctness/noChildrenProp: form needs it */
import { create } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import AddModeratorIcon from "@mui/icons-material/AddModerator";
import BugReportIcon from "@mui/icons-material/BugReport";
import CleaningServicesIcon from "@mui/icons-material/CleaningServices";
import DeveloperBoardIcon from "@mui/icons-material/DeveloperBoard";
import EmergencyRecordingIcon from "@mui/icons-material/EmergencyRecording";
import GradingIcon from "@mui/icons-material/Grading";
import HeadsetMicIcon from "@mui/icons-material/HeadsetMic";
import LanIcon from "@mui/icons-material/Lan";
import PaymentIcon from "@mui/icons-material/Payment";
import QueryStatsIcon from "@mui/icons-material/QueryStats";
import SettingsIcon from "@mui/icons-material/Settings";
import ShareIcon from "@mui/icons-material/Share";
import TravelExploreIcon from "@mui/icons-material/TravelExplore";
import UpdateIcon from "@mui/icons-material/Update";
import WebAssetIcon from "@mui/icons-material/WebAsset";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonGroup from "@mui/material/ButtonGroup";
import Grid from "@mui/material/Grid";
import Link from "@mui/material/Link";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { z } from "zod/v4";
import { ContainerWithHeaderAndButtons } from "../component/ContainerWithHeaderAndButtons.tsx";
import { ManualDemoUpload } from "../component/demo/ManualDemoUpload.tsx";
import { ErrorDetails } from "../component/ErrorDetails.tsx";
import { UploadButton } from "../component/form/button/UploadButton.tsx";
import { CheckboxField } from "../component/form/field/CheckboxField.tsx";
import { LoadingPlaceholder } from "../component/LoadingPlaceholder.tsx";
import { SubHeading } from "../component/SubHeading.tsx";
import { StatBucketsAdmin } from "../component/stats/StatBucketsAdmin.tsx";
import { TabButton } from "../component/TabButton.tsx";
import { TabSection } from "../component/TabSection.tsx";
import { useAppForm } from "../contexts/formContext.tsx";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import { type Asset, AssetService } from "../rpc/asset/v1/asset_pb.ts";
import { Action, ConfigService, DemoStrategy, Level, UpdateRequestSchema } from "../rpc/config/v1/config_pb.ts";
import { get, update } from "../rpc/config/v1/config-ConfigService_connectquery.ts";
import { DemoService } from "../rpc/demo/v1/demo_pb.ts";
import { NetworkService } from "../rpc/network/v1/network_pb.ts";
import { finalTransport } from "../transport.ts";
import { logErr } from "../util/errors.ts";
import { enumValues } from "../util/lists.ts";
import { toTitleCase } from "../util/strings.ts";
import { emptyOrNullString } from "../util/types.ts";

const settingsSchema = z.object({
	section: z
		.enum([
			"general",
			"filters",
			"demo",
			"patreon",
			"discord",
			"logging",
			"geoLocation",
			"debug",
			"localStore",
			"anticheat",
			"network",
			"ssh",
			"exports",
			"stats",
		])
		.optional()
		.default("general"),
});

const RATING_DOCS_URL = "https://github.com/leighmacdonald/gbans/blob/master/docs/docs/guide/stats.md";
const SYNELO_ISSUE_URL = "https://github.com/leighmacdonald/gbans/issues/696";

const RATING_ALGORITHMS = [
	{
		name: "trueskill",
		label: "TrueSkill (default)",
		description:
			"Bayesian two-team ratings with uncertainty (mu/sigma), draw support and per-match skill drift. Players stay unranked until 5 rated matches.",
		links: [{ href: `${RATING_DOCS_URL}#choosing-a-rating-algorithm`, label: "Rating algorithm docs" }],
	},
	{
		name: "elo",
		label: "Elo",
		description:
			"Classic team Elo starting at 1000 with a fixed K-factor of 32. Simple and predictable, but no uncertainty estimate or provisional period.",
		links: [{ href: `${RATING_DOCS_URL}#choosing-a-rating-algorithm`, label: "Rating algorithm docs" }],
	},
	{
		name: "synelo",
		label: "SynElo",
		description:
			"Team Elo with a dynamic K-factor based on a 500-event convergence window, Gaussian compression, a rating floor of 100 and a 50-round shadow period.",
		links: [
			{ href: `${RATING_DOCS_URL}#choosing-a-rating-algorithm`, label: "Rating algorithm docs" },
			{ href: SYNELO_ISSUE_URL, label: "SynElo design (issue #696)" },
		],
	},
] as const;

const BALANCERS = [
	{
		name: "alternating",
		label: "Alternating (default)",
		description:
			"Sorts players by rating and assigns red/blue/red/blue from strongest to weakest. Fast and predictable.",
		links: [{ href: `${RATING_DOCS_URL}#team-balancing`, label: "Team balancing docs" }],
	},
	{
		name: "serpentine",
		label: "Serpentine",
		description:
			"Snake draft order (red/blue/blue/red) spreads the strongest players more evenly than simple alternating.",
		links: [{ href: `${RATING_DOCS_URL}#team-balancing`, label: "Team balancing docs" }],
	},
	{
		name: "gosper",
		label: "Gosper",
		description:
			"Exhaustively searches for the split with the smallest rating difference using Gosper's hack, with a greedy swap fallback for large pools.",
		links: [
			{ href: `${RATING_DOCS_URL}#team-balancing`, label: "Team balancing docs" },
			{ href: SYNELO_ISSUE_URL, label: "Balancing design (issue #696)" },
		],
	},
] as const;

export const Route = createFileRoute("/_admin/admin/settings")({
	component: AdminSettings,
	validateSearch: (search) => settingsSchema.parse(search),
	loader: async ({ context }) => {
		const configClient = createClient(ConfigService, finalTransport);
		const conf = await context.queryClient.fetchQuery({
			queryKey: createConnectQueryKey({
				schema: ConfigService,
				transport: finalTransport,
				cardinality: "finite",
			}),
			queryFn: async () => {
				return await configClient.get({});
			},
		});
		return conf.config;
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "System Settings", description: "Edit core system settings." }),
	}),
});

type tabs =
	| "general"
	| "filters"
	| "demo"
	| "patreon"
	| "discord"
	| "logging"
	| "geoLocation"
	| "debug"
	| "anticheat"
	| "network"
	| "localStore"
	| "ssh"
	| "exports"
	| "stats";

const ConfigContainer = ({ children }: { children: ReactNode[] }) => {
	return (
		<Grid container spacing={4}>
			{children}
		</Grid>
	);
};

function AdminSettings() {
	const { sendFlash, sendError } = useUserFlashCtx();
	const queryClient = useQueryClient();
	const { section } = Route.useSearch();
	const navigate = useNavigate();
	const [tab, setTab] = useState<tabs>(section);

	const { data, isLoading, isError, error } = useQuery(get);

	const mutation = useMutation(update, {
		onSuccess: async () => {
			sendFlash("success", "Settings saved successfully");
			// Refetch so the form and any other consumers show the saved values.
			await queryClient.invalidateQueries({
				queryKey: createConnectQueryKey({
					schema: ConfigService.method.get,
					cardinality: "finite",
					transport: finalTransport,
				}),
			});
		},
		onError: sendError,
	});

	const form = useAppForm({
		onSubmit: async ({ value }) => {
			mutation.mutate(create(UpdateRequestSchema, { config: { ...data?.config, ...(value as object) } }));
		},
		defaultValues: data?.config,
	});

	const onSuccessFavicon = useCallback(
		async (asset: Asset) => {
			form.setFieldValue("general.favicon", asset.assetId);
		},
		[form],
	);

	const onSuccessBanner = useCallback(
		async (asset: Asset) => {
			form.setFieldValue("general.bannerImage", asset.assetId);
		},
		[form],
	);

	const onUpdateDB = useCallback(async () => {
		const networkClient = createClient(NetworkService, finalTransport);
		try {
			await queryClient.fetchQuery({
				queryKey: createConnectQueryKey({
					schema: AssetService,
					transport: finalTransport,
					cardinality: "finite",
				}),
				queryFn: async () => {
					return await networkClient.updateDB({});
				},
			});
			sendFlash("success", "Started database update");
		} catch (e) {
			logErr(e);
			sendFlash("error", "Update already running");
		}
	}, [sendFlash, queryClient.fetchQuery]);

	const onCleanup = useCallback(async () => {
		const demosClient = createClient(DemoService, finalTransport);

		try {
			await queryClient.fetchQuery({
				queryKey: createConnectQueryKey({
					schema: DemoService,
					transport: finalTransport,
					cardinality: "finite",
				}),
				queryFn: async () => {
					return await demosClient.runCleanup({});
				},
			});
			sendFlash("success", "Cleanup started");
		} catch (e) {
			logErr(e);
			sendFlash("error", "Cleanup failed to start");
		}
	}, [queryClient.fetchQuery, sendFlash]);

	const faviconURL = useMemo(() => {
		const value = form.getFieldValue("general.favicon") as string;
		if (emptyOrNullString(value)) {
			return "";
		}
		if (value.startsWith("http")) {
			return value as string;
		}
		return `/asset/${value}`;
	}, [form]);

	const bannerURL = useMemo(() => {
		const value = form.getFieldValue("general.bannerImage") as string;
		if (emptyOrNullString(value)) {
			return "/banner-default.webp";
		}
		if (value.startsWith("http")) {
			return value as string;
		}
		return `/asset/${value}`;
	}, [form]);

	const onTabClick = useCallback(
		async (section: tabs) => {
			setTab(section);
			await navigate({
				to: "/admin/settings",
				replace: true,
				search: { section },
			});
		},
		[navigate],
	);
	if (isError) {
		return <ErrorDetails error={error} />;
	}
	if (isLoading) {
		return <LoadingPlaceholder />;
	}

	return (
		<ContainerWithHeaderAndButtons title={"System Settings"} iconLeft={<DeveloperBoardIcon />}>
			<Grid container spacing={2}>
				<Grid
					size={{ xs: 12, sm: 3, md: 2 }}
					sx={{
						padding: 0,
					}}
				>
					<Box
						sx={{
							// An even grid keeps the wrapped tabs aligned in columns
							// instead of ragged rows of differing widths on phones.
							display: { xs: "grid", sm: "flex" },
							gridTemplateColumns: { xs: "repeat(auto-fit, minmax(150px, 1fr))", sm: "1fr" },
							flexDirection: "column",
							gap: 1,
							padding: { xs: 0, sm: 2 },
						}}
					>
						<TabButton
							tab={"general"}
							onClick={onTabClick}
							icon={<SettingsIcon />}
							currentTab={tab}
							label={"General"}
						/>
						<TabButton
							tab={"filters"}
							onClick={onTabClick}
							icon={<AddModeratorIcon />}
							currentTab={tab}
							label={"Filters"}
						/>
						<TabButton
							tab={"demo"}
							onClick={onTabClick}
							icon={<EmergencyRecordingIcon />}
							currentTab={tab}
							label={"Demos"}
						/>
						<TabButton
							tab={"discord"}
							onClick={onTabClick}
							icon={<HeadsetMicIcon />}
							currentTab={tab}
							label={"Discord"}
						/>
						<TabButton
							tab={"logging"}
							onClick={onTabClick}
							icon={<GradingIcon />}
							currentTab={tab}
							label={"Logging"}
						/>
						<TabButton
							tab={"geoLocation"}
							onClick={onTabClick}
							icon={<TravelExploreIcon />}
							currentTab={tab}
							label={"GeoDB"}
						/>
						<TabButton
							tab={"debug"}
							onClick={onTabClick}
							icon={<BugReportIcon />}
							currentTab={tab}
							label={"Debug"}
						/>
						<TabButton
							tab={"localStore"}
							onClick={onTabClick}
							icon={<WebAssetIcon />}
							currentTab={tab}
							label={"Assets"}
						/>
						<TabButton
							tab={"network"}
							onClick={onTabClick}
							icon={<LanIcon />}
							currentTab={tab}
							label={"Network"}
						/>
						<TabButton
							tab={"anticheat"}
							onClick={onTabClick}
							icon={<LanIcon />}
							currentTab={tab}
							label={"Anticheat"}
						/>
						<TabButton tab={"ssh"} onClick={onTabClick} icon={<LanIcon />} currentTab={tab} label={"SSH"} />
						<TabButton
							tab={"patreon"}
							onClick={onTabClick}
							icon={<PaymentIcon />}
							currentTab={tab}
							label={"Patreon"}
						/>
						<TabButton
							tab={"exports"}
							onClick={onTabClick}
							icon={<ShareIcon />}
							currentTab={tab}
							label={"Exports"}
						/>
						<TabButton
							tab={"stats"}
							onClick={onTabClick}
							icon={<QueryStatsIcon />}
							currentTab={tab}
							label={"Stats"}
						/>

						<Typography
							sx={{
								padding: 1,
								gridColumn: { xs: "1 / -1", sm: "auto" },
							}}
						>
							Note that many settings will not take effect until app restart.
						</Typography>
					</Box>
				</Grid>

				<TabSection
					tab={"general"}
					currentTab={tab}
					label={"General"}
					description={"Core settings that do not fit into a subcategory"}
				>
					<form
						id="form-general"
						name="form-general"
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.siteName"}
									children={(field) => {
										return (
											<field.TextField
												label={"Site Name"}
												helperText={
													"Shown in the browser title, the top bar and page headings."
												}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.siteDescription"}
									children={(field) => {
										return (
											<field.TextField
												label={"Description"}
												helperText={"Short summary of the community, used in page metadata."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.favicon"}
									children={(field) => {
										return (
											<field.TextField
												label={"Favicon URL"}
												helperText={
													"URL of the browser tab icon. Uploading a file below fills this in."
												}
											/>
										);
									}}
								/>
								<UploadButton onSuccess={onSuccessFavicon} />
								<img src={faviconURL} width={64} height={64} alt={"favicon"} />
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Welcome Banner Image</SubHeading>
								<form.AppField
									name={"general.bannerImage"}
									children={(field) => {
										return (
											<field.TextField
												label={"Banner Image URL"}
												helperText={"URL of the image used as the default page banner."}
											/>
										);
									}}
								/>
								<UploadButton onSuccess={onSuccessBanner} />
								<img
									src={bannerURL}
									width={256}
									alt={"banner"}
									style={{ maxWidth: "100%", height: "auto" }}
								/>
								<Typography variant={"body2"} color={"textSecondary"}>
									Shown as the background of the homepage welcome heading. Accepts an asset id, an
									external URL, or empty for the default 2Fort screenshot (© Valve Corporation, via
									the official TF2 Wiki).
								</Typography>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.assetUrl"}
									children={(field) => {
										return (
											<field.TextField
												label={"URL path pointing to assets"}
												helperText={"Base URL that demo, screenshot and media links point at."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.srcdsLogAddr"}
									children={(field) => {
										return (
											<field.TextField
												label={"UDP Log Listen Address"}
												helperText={"Address the game servers send log events to, eg :9876."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading> Sentry support (frontend)</SubHeading>
								<form.AppField
									name={"general.sentryDsnWeb"}
									children={(field) => {
										return (
											<field.TextField
												label={"Sentry DSN Address"}
												helperText={"Sentry DSN for errors raised by the web app. Optional."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading> Sentry support (backend)</SubHeading>
								<form.AppField
									name={"general.sentryDsn"}
									children={(field) => {
										return (
											<field.TextField
												label={"Sentry DSN Address"}
												helperText={"Sentry DSN for errors raised by the backend. Optional."}
											/>
										);
									}}
								/>
							</Grid>

							<Typography variant={"h5"}>Configure Toplevel Features</Typography>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.defaultRoute"}
									children={(field) => {
										return (
											<field.TextField
												label={"Default Index Route"}
												helperText={"Route opened at the site root, eg /stats or /servers."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.newsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable news features."}
												helperText={"Show the news page and its navigation entry."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.forumsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable forums"}
												helperText={"Show the community forums."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.contestsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable contests"}
												helperText={"Show the contests page."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.wikiEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable Wiki"}
												helperText={"Show the wiki pages."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.demosEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable Demo/STV Support"}
												helperText={"Show the demo and STV browsing pages."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.serversEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable Servers Page"}
												helperText={"Show the public server list."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.reportsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable User Reports"}
												helperText={"Allow players to submit reports."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.anonmodEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable anonymized moderators"}
												helperText={
													"Show moderator actions under generated aliases instead of real names."
												}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.chatlogsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable public chatlogs"}
												helperText={"Let signed in players browse public chat logs."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.mgeEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable mge rankings"}
												helperText={"Show MGE duel rankings and history."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.speedrunsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable 1000 Uncles Speedruns support"}
												helperText={"Show the 1000 Uncles speedrun leaderboards."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.awardsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable player awards"}
												helperText={"Show player awards on profiles and the stats pages."}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"filters"}
					currentTab={tab}
					label={"Word Filters"}
					description={
						"Word filters are a form of auto-moderation that scans " +
						"incoming chat logs and usernames for matching values and handles them accordingly"
					}
				>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"filters.enabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable Word Filters"}
												helperText={"Check chat for blocked words before players see it."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"filters.warningTimeout"}
									children={(field) => {
										return (
											<field.NumberField
												label={"How long until a warning expires (seconds)"}
												helperText={"Seconds a warning stays active before it expires."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								{" "}
								<form.AppField
									name={"filters.warningLimit"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Maximum number of warnings allowed"}
												helperText={
													"Warnings a player may collect before the configured action runs."
												}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"filters.dry"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable dry run mode"}
												helperText={"Log what would happen without kicking or banning anyone."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"filters.pingDiscord"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Send discord notices on match"}
												helperText={"Post filter hits to the word filter Discord channel."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"filters.maxWeight"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Max Weight"}
												helperText={"Weight a message may accumulate before it is acted on."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"filters.checkTimeout"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Check Frequency (seconds)"}
												helperText={"How often buffered chat is checked, in seconds."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"filters.matchTimeout"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Match Timeout"}
												helperText={
													"How long a message is remembered when tracking repeats, in seconds."
												}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"demo"}
					currentTab={tab}
					label={"Demos/SourceTV"}
					description={"How to handle demo storage and cleanup"}
				>
					<ConfigContainer>
						<Grid size={{ xs: 12 }}>
							<Button
								startIcon={<CleaningServicesIcon />}
								variant={"contained"}
								color={"secondary"}
								onClick={onCleanup}
							>
								Start Cleanup
							</Button>
						</Grid>
						<Grid size={{ xs: 12 }}>
							<ManualDemoUpload />
						</Grid>
					</ConfigContainer>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"demo.cleanupEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable Scheduled Demo Cleanup"}
												helperText={"Delete old demos automatically when disk space runs low."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"demo.strategy"}
									children={(field) => {
										return (
											<field.SelectDemoStrategyField
												label={"Cleanup Strategy"}
												helperText={
													"Percent frees space down to the target, count keeps the newest demos."
												}
												items={enumValues(DemoStrategy)}
												renderItem={(item) => {
													return (
														<MenuItem key={item} value={item}>
															{DemoStrategy[item]}
														</MenuItem>
													);
												}}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"demo.cleanupMinPct"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Minimum percent free space to retain"}
												helperText={"Stop deleting once this percentage of the disk is free."}
												min={1}
												max={100}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"demo.cleanupMount"}
									children={(field) => {
										return (
											<field.TextField
												label={"Mount point to check for free space"}
												helperText={
													"Filesystem path whose free space is checked, eg / or .cache."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"demo.countLimit"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Max amount of demos to keep"}
												helperText={
													"Keep at most this many demos when using the count strategy."
												}
												min={0}
												max={1000000}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"demo.parserUrl"}
									children={(field) => {
										return (
											<field.TextField
												label={"URL for demo parsing submissions"}
												helperText={
													"Base URL of the demo parser that imported demos are sent to."
												}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection tab={"patreon"} currentTab={tab} label={"Patreon"} description={"Connect to patreon API"}>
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
									name={"patreon.enabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable Patreon Integration"}
												helperText={"Enable the Patreon integration."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"patreon.integrationsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable website integrations"}
												helperText={"Show Patreon badges and links in the web app."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"patreon.clientId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Client ID"}
												helperText={"OAuth client id from your Patreon app."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"patreon.clientSecret"}
									children={(field) => {
										return (
											<field.TextField
												label={"Client Secret"}
												helperText={"OAuth client secret from your Patreon app."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"patreon.creatorAccessToken"}
									children={(field) => {
										return (
											<field.TextField
												label={"Access Token"}
												helperText={
													"Access token for the creator account. Refreshed automatically."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"patreon.creatorRefreshToken"}
									children={(field) => {
										return (
											<field.TextField
												label={"Refresh Token"}
												helperText={"Refresh token for the creator account."}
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
				</TabSection>
				<TabSection tab={"discord"} currentTab={tab} label={"Discord"} description={"Support for discord bot"}>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.enabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable discord integration"}
												helperText={"Enable Discord notifications."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.botEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Discord Bot"}
												helperText={"Run the bot features as well as the webhooks."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.integrationsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable website integrations"}
												helperText={"Add Discord account linking to player profiles."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.appId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Discord app ID"}
												helperText={
													"Application (client) id from the Discord developer portal."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.appSecret"}
									children={(field) => {
										return (
											<field.TextField
												label={"Discord bot app secret"}
												helperText={"OAuth client secret from the Discord developer portal."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.linkId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Invite link ID"}
												helperText={
													"Invite code used to build the discord.gg join link, eg caQKCWFMrN."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.token"}
									children={(field) => {
										return (
											<field.TextField
												label={"Discord Bot Token"}
												helperText={"Bot token used to post messages. Keep this secret."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.guildId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Discord guild ID"}
												helperText={"Discord server the channel settings below belong to."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.logChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Log channel ID"}
												helperText={"Channel that receives general backend notifications."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.publicLogChannelEnable"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable public log channel"}
												helperText={"Also post general notifications to a public channel."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.modPingRoleId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Mod ping role ID"}
												helperText={"Role pinged when a moderator is needed."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.publicLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Public log channel ID"}
												helperText={"Public channel for general notifications."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.publicMatchLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Public match log channel ID"}
												helperText={"Public channel for match results."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.voteLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Vote log channel ID"}
												helperText={"Channel for kicks and votes."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.chatLogEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Send chat and connect messages to Discord"}
												helperText={"Mirror in-game chat and connection events to Discord."}
											/>
										);
									}}
								/>
								<form.AppField
									name={"discord.chatLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"In game chat log channel ID"}
												helperText={"Channel that receives in-game chat."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.chatFilterWarnLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Chat filter warn log channel ID"}
												helperText={"Channel for chat filter warnings."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.appealLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Appeal changelog channel ID"}
												helperText={"Channel for ban appeal changes."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.banLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"New ban log channel ID"}
												helperText={"Channel for new bans."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.forumLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Forum activity log channel ID"}
												helperText={"Channel for new forum posts."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.wordFilterLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Word filter log channel ID"}
												helperText={"Channel for blocked word hits."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.kickLogChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Kick log channel ID"}
												helperText={"Channel for kicks."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.seedChannelId"}
									children={(field) => {
										return (
											<field.TextField
												label={"Seed request channel ID"}
												helperText={"Channel used for server seeding requests."}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection tab={"logging"} currentTab={tab} label={"Logging"} description={"Configure logger"}>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"log.level"}
									children={(field) => {
										return (
											<field.SelectLevelField
												label={"Log Level"}
												helperText={"Minimum level written to the log file."}
												items={enumValues(Level)}
												renderItem={(item) => {
													return (
														<MenuItem key={item} value={item}>
															{toTitleCase(Level[item])}
														</MenuItem>
													);
												}}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"log.file"}
									children={(field) => {
										return (
											<field.TextField
												label={"Log file"}
												helperText={"Path of the log file. Leave empty to log to stdout only."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"log.httpEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable HTTP request logs"}
												helperText={"Log incoming HTTP requests."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"log.httpOtelEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable OpenTelemetry Support"}
												helperText={"Export HTTP traces with OpenTelemetry."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"log.httpLevel"}
									children={(field) => {
										return (
											<field.SelectLevelField
												label={"HTTP Log Level"}
												helperText={"Minimum level for HTTP request logs."}
												items={enumValues(Level)}
												renderItem={(item) => {
													return (
														<MenuItem key={item} value={item}>
															{toTitleCase(Level[item])}
														</MenuItem>
													);
												}}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"geoLocation"}
					currentTab={tab}
					label={"Geo Location"}
					description={"Configure ip2location integration"}
				>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								IP2Location is a 3rd party service that provides geoip databases along with some basic
								proxy detections. gbans uses the IP2Location LITE database for{" "}
								<Link href="https://lite.ip2location.com">IP geolocation</Link>. You must register for
								an account to get an API key.
							</Grid>
							<Grid size={{ xs: 12 }}>
								<Button variant={"contained"} startIcon={<UpdateIcon />} onClick={onUpdateDB}>
									Update Database
								</Button>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"geoLocation.enabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable geolocation services"}
												helperText={"Look up the country and city of player IP addresses."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"geoLocation.token"}
									children={(field) => {
										return (
											<field.TextField
												label={"API Key"}
												helperText={"API key for the IP2Location download service."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"geoLocation.cachePath"}
									children={(field) => {
										return (
											<field.TextField
												label={"Database download cache path"}
												helperText={"Where the downloaded database is cached, eg .cache."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"geoLocation.updateIntervalDays"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Auto update interval (days)"}
												helperText={"Days between database downloads."}
												min={0}
												max={365}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"localStore"}
					currentTab={tab}
					label={"Local Asset Store"}
					description={"Configure local asset storage"}
				>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"localStore.pathRoot"}
									children={(field) => {
										return (
											<field.TextField
												label={"Path to store assets"}
												helperText={"Directory that uploaded assets are written to."}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"network"}
					currentTab={tab}
					label={"Network"}
					description={"Advanced Networking Functionality"}
				>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<Typography variant={"h3"}>Steam Datagram Relay</Typography>
								<Typography variant={"body1"}>
									Steam Datagram Relay (SDR) is Valve's virtual private gaming network.
								</Typography>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"network.sdrEnabled"}
									children={() => {
										return (
											<CheckboxField
												label={"Enable SDR networking mode"}
												helperText={"Route server traffic over Steam's relay network."}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection tab={"anticheat"} currentTab={tab} label={"Anticheat"} description={"Stac configuration"}>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.enabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable anticheat log downloading & features"}
												helperText={
													"Download and analyse anticheat logs from the game servers."
												}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.action"}
									children={(field) => {
										return (
											<field.SelectActionField
												label={"Punishment Strategy"}
												helperText={
													"Punishment applied when a player exceeds the thresholds below."
												}
												items={enumValues(Action)}
												renderItem={(item) => {
													return (
														<MenuItem key={item} value={item}>
															{Action[item]}
														</MenuItem>
													);
												}}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.duration"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Duration"}
												helperText={"Length of the punishment for a detected cheater."}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxAimSnaps"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_aim_snap"}
												helperText={
													"Aim snap detections allowed before the player is actioned."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxPsilent"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_psilent"}
												helperText={"PSilent detections allowed before actioning."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxBhop"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_bhop"}
												helperText={"Bunny hop detections allowed before actioning."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxFakeAng"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_fake_ang"}
												helperText={"Fake angle detections allowed before actioning."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxCmdNum"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_cmd_num"}
												helperText={
													"Invalid command number detections allowed before actioning."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxTooManyConnections"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_too_many_connections"}
												helperText={"Excess connection attempts allowed before actioning."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxCheatCvar"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_cheat_cvar"}
												helperText={"Cheat cvar detections allowed before actioning."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxOobVar"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_oob_var"}
												helperText={
													"Out of bounds variable detections allowed before actioning."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"anticheat.maxInvalidUserCmd"}
									children={(field) => {
										return (
											<field.NumberField
												label={"max_invalid_user_cmd"}
												helperText={"Invalid user commands allowed before actioning."}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"ssh"}
					currentTab={tab}
					label={"SSH/SCP Asset Fetching"}
					description={"Configure ssh settings for downloading demos"}
				>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.enabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable SSH downloader"}
												helperText={"Fetch demos and logs from the servers over SSH."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.username"}
									children={(field) => {
										return (
											<field.TextField
												label={"SSH username"}
												helperText={"SSH account used to connect to the servers."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.port"}
									children={(field) => {
										return (
											<field.NumberField
												label={"SSH port"}
												helperText={"SSH port on the game servers."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.privateKeyPath"}
									children={(field) => {
										return (
											<field.TextField
												label={"Path to private key"}
												helperText={"Path to the private key, eg /path/id_ed25519."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.password"}
									children={(field) => {
										return (
											<field.TextField
												label={"SSH/Private key password"}
												helperText={
													"Password for the key or account. Leave empty when not needed."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.updateInterval"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Check frequency (seconds)"}
												helperText={"Seconds between checks for new demos."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.timeout"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Connection timeout (seconds)"}
												helperText={"Seconds before a connection attempt is abandoned."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.demoPathFmt"}
									children={(field) => {
										return (
											<field.TextField
												label={"Path format for retrieving demos"}
												helperText={
													"Path to the demos on the server. %s is replaced by the server name."
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"ssh.stacPathFmt"}
									children={(field) => {
										return (
											<field.TextField
												label={"Path format for retrieving stac logs"}
												helperText={
													"Path to the stac logs on the server. %s is replaced by the server name."
												}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"exports"}
					currentTab={tab}
					label={"Ban List Exports"}
					description={"Configure what is exported"}
				>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"exports.authorizedKeys"}
									children={(field) => {
										return (
											<field.TextField
												label={"Authorized Keys (comma separated)."}
												helperText={"Comma separated API keys allowed to read the ban exports."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"exports.bdEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable tf2 bot detector compatible export"}
												helperText={"Serve bans in the tf2 bot detector format."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"exports.valveEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable srcds formatted ban list"}
												helperText={"Serve bans in the srcds ban list format."}
											/>
										);
									}}
								/>
							</Grid>
							{/*<Grid size={{xs: 12}}>*/}
							{/*    <Field*/}
							{/*        name={'authorized_keys'}*/}
							{/*        validators={{*/}
							{/*            onChange: z.string()*/}
							{/*        }}*/}
							{/*        children={(props) => {*/}
							{/*            return <TextFieldSimple {...props} label={'API Key'} />;*/}
							{/*        }}*/}
							{/*    />*/}
							{/*</Grid>*/}

							<Grid size={{ xs: 12 }}>
								<form.AppForm>
									<ButtonGroup>
										<form.ResetButton />
										<form.SubmitButton />
									</ButtonGroup>
								</form.AppForm>
							</Grid>
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"debug"}
					currentTab={tab}
					label={"Debug"}
					description={"Configure debug options. Should not be used in production."}
				>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"debug.skipOpenIdValidation"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Skip OpenID validation"}
												helperText={
													"Accept Steam OpenID logins without verifying them. Testing only."
												}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"debug.addRconLogAddress"}
									children={(field) => {
										return (
											<field.TextField
												label={"Extra log_address"}
												helperText={"Extra log_address line added to the server configs."}
												placeholder={"127.0.0.1:27715"}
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
						</ConfigContainer>
					</form>
				</TabSection>
				<TabSection
					tab={"stats"}
					currentTab={tab}
					label={"Stats"}
					description={"Configure stat buckets, the refresh schedule and the rating algorithm"}
				>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<ConfigContainer>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"general.statsEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable Game Stats"}
												helperText={"Collect match stats and show the stats pages."}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<Typography variant={"h4"}>Refresh Schedule</Typography>
								<Typography variant={"body2"} color={"textSecondary"}>
									A 5-field cron expression (minute, hour, day of month, month, day of week) that
									controls when the aggregated stats views are refreshed. Defaults to{" "}
									<kbd>5 0 * * *</kbd>, which refreshes daily at 00:05 server local time. Changes
									apply without restarting the app.
								</Typography>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"stats.refreshSchedule"}
									children={(field) => {
										return (
											<field.TextField
												label={"Cron schedule"}
												helperText={"Cron schedule for recalculating ratings, eg 0 * * * *."}
												placeholder={"5 0 * * *"}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<Typography variant={"h4"}>Rating Algorithm</Typography>
								<Typography variant={"body2"} color={"textSecondary"}>
									Skill calculation used for player ratings. Trueskill is the default. Elo is a
									simpler alternative without an uncertainty estimate, and SynElo adds a dynamic
									K-factor, a shadow period and balanced-team solving. Changing this requires a
									restart and rebases every player's rating on the next stats refresh.
								</Typography>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"stats.ratingAlgorithm"}
									children={(field) => {
										const info =
											RATING_ALGORITHMS.find((item) => item.name === field.state.value) ??
											RATING_ALGORITHMS[0];

										return (
											<field.SelectField
												label={"Algorithm"}
												items={RATING_ALGORITHMS.map((item) => item.name)}
												renderItem={(item) => {
													const option =
														RATING_ALGORITHMS.find(
															(candidate) => candidate.name === item,
														) ?? RATING_ALGORITHMS[0];

													return (
														<MenuItem key={item} value={item}>
															<Stack>
																<Typography variant={"body2"}>
																	{option.label}
																</Typography>
																<Typography variant={"caption"} color={"textSecondary"}>
																	{option.description}
																</Typography>
															</Stack>
														</MenuItem>
													);
												}}
												helperText={
													<Stack direction={"row"} spacing={2} flexWrap={"wrap"}>
														{info.links.map((link) => (
															<Link
																key={link.href}
																href={link.href}
																target={"_blank"}
																rel={"noopener noreferrer"}
																variant={"caption"}
															>
																{link.label}
															</Link>
														))}
													</Stack>
												}
											/>
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<Typography variant={"h4"}>Balancer</Typography>
								<Typography variant={"body2"} color={"textSecondary"}>
									Algorithm used to split players into balanced teams for scrambles. Alternating is
									the default; serpentine improves parity, and gosper searches exhaustively for the
									best split up to a configurable pool size. Changing this requires a restart.
								</Typography>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"stats.balanceAlgorithm"}
									children={(field) => {
										const info =
											BALANCERS.find((item) => item.name === field.state.value) ?? BALANCERS[0];

										return (
											<field.SelectField
												label={"Balancer"}
												items={BALANCERS.map((item) => item.name)}
												renderItem={(item) => {
													const option =
														BALANCERS.find((candidate) => candidate.name === item) ??
														BALANCERS[0];

													return (
														<MenuItem key={item} value={item}>
															<Stack>
																<Typography variant={"body2"}>
																	{option.label}
																</Typography>
																<Typography variant={"caption"} color={"textSecondary"}>
																	{option.description}
																</Typography>
															</Stack>
														</MenuItem>
													);
												}}
												helperText={
													<Stack direction={"row"} spacing={2} flexWrap={"wrap"}>
														{info.links.map((link) => (
															<Link
																key={link.href}
																href={link.href}
																target={"_blank"}
																rel={"noopener noreferrer"}
																variant={"caption"}
															>
																{link.label}
															</Link>
														))}
													</Stack>
												}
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
						</ConfigContainer>
					</form>
					<ConfigContainer>
						<Grid size={{ xs: 12 }}>
							<StatBucketsAdmin />
						</Grid>
					</ConfigContainer>
				</TabSection>
			</Grid>
		</ContainerWithHeaderAndButtons>
	);
}
