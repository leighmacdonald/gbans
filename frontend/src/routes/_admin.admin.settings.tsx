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
					size={{ xs: 4, sm: 3, md: 2 }}
					sx={{
						padding: 0,
					}}
				>
					<Stack
						spacing={1}
						sx={{
							padding: 2,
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
							}}
						>
							Note that many settings will not take effect until app restart.
						</Typography>
					</Stack>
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
								<SubHeading>
									This name is displayed in various places throughout the app such as the title bar
									and site heading. It should be short and simple.
								</SubHeading>
								<form.AppField
									name={"general.siteName"}
									children={(field) => {
										return <field.TextField label={"Site Name"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Description of the community</SubHeading>
								<form.AppField
									name={"general.siteDescription"}
									children={(field) => {
										return <field.TextField label={"Description"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Favicon URL</SubHeading>
								<form.AppField
									name={"general.favicon"}
									children={(field) => {
										return <field.TextField label={"Favicon URL"} />;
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
										return <field.TextField label={"Banner Image URL"} />;
									}}
								/>
								<UploadButton onSuccess={onSuccessBanner} />
								<img src={bannerURL} width={256} alt={"banner"} />
								<Typography variant={"body2"} color={"textSecondary"}>
									Shown as the background of the homepage welcome heading. Accepts an asset id, an
									external URL, or empty for the default 2Fort screenshot (© Valve Corporation, via
									the official TF2 Wiki).
								</Typography>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									If you have an asset under a different subdir you should change this.
								</SubHeading>
								<form.AppField
									name={"general.assetUrl"}
									children={(field) => {
										return <field.TextField label={"URL path pointing to assets"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									What address to listen for UDP log events. host:port format. If host is empty, it
									will listen on all available hosts.
								</SubHeading>
								<form.AppField
									name={"general.srcdsLogAddr"}
									children={(field) => {
										return <field.TextField label={"UDP Log Listen Address"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading> Sentry support (frontend)</SubHeading>
								<form.AppField
									name={"general.sentryDsnWeb"}
									children={(field) => {
										return <field.TextField label={"Sentry DSN Address"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading> Sentry support (backend)</SubHeading>
								<form.AppField
									name={"general.sentryDsn"}
									children={(field) => {
										return <field.TextField label={"Sentry DSN Address"} />;
									}}
								/>
							</Grid>

							<Typography variant={"h5"}>Configure Toplevel Features</Typography>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Sets the default page to load when a user opens the root url <kbd>example.com/</kbd>
									.
								</SubHeading>
								<form.AppField
									name={"general.defaultRoute"}
									children={(field) => {
										return <field.TextField label={"Default Index Route"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Enable the news/blog functionality.</SubHeading>
								<form.AppField
									name={"general.newsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable news features."} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Enabled/disable the forums functionality.</SubHeading>
								<form.AppField
									name={"general.forumsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable forums"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enable contests in which users can participate. Users can submit entries and users
									can vote on them.
								</SubHeading>
								<form.AppField
									name={"general.contestsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable contests"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enables a wiki section which is editable by moderators, and viewable by the public.
								</SubHeading>
								<form.AppField
									name={"general.wikiEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable Wiki"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Allows users to search and download demos.</SubHeading>
								<form.AppField
									name={"general.demosEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable Demo/STV Support"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enables the server status page showing the current map and player counts.
								</SubHeading>
								<form.AppField
									name={"general.serversEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable Servers Page"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Allows users to report other users.</SubHeading>
								<form.AppField
									name={"general.reportsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable User Reports"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Anonymizes moderator replies to reports and ban appeals. Non-moderators see each
									reply under a random fake name and avatar (unique per issue and per moderator, with
									no steam id). Moderators always see the real author, along with the assigned alias.
								</SubHeading>
								<form.AppField
									name={"general.anonmodEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable anonymized moderators"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Enable showing the searchable chatlogs.</SubHeading>
								<form.AppField
									name={"general.chatlogsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable public chatlogs"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Enable showing the mge rankings.</SubHeading>
								<form.AppField
									name={"general.mgeEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable mge rankings"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Enables the 1000 Uncles Speedruns tracking support.</SubHeading>
								<form.AppField
									name={"general.speedrunsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable 1000 Uncles Speedruns support"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enables player awards. Awards are resolved after the nightly stats refresh and shown
									on profiles and the awards page. Turning this off keeps existing awards but hides
									them.
								</SubHeading>
								<form.AppField
									name={"general.awardsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable player awards"} />;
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
								<SubHeading>Enable/disable the feature</SubHeading>
								<form.AppField
									name={"filters.enabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable Word Filters"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									If a user gets a warning, it will expire after this duration of time.
								</SubHeading>
								<form.AppField
									name={"filters.warningTimeout"}
									children={(field) => {
										return (
											<field.NumberField label={"How long until a warning expires (seconds)"} />
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								{" "}
								<SubHeading>
									A hard limit to the number of warnings a user can receive before action is taken.
								</SubHeading>
								<form.AppField
									name={"filters.warningLimit"}
									children={(field) => {
										return <field.NumberField label={"Maximum number of warnings allowed"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Run the chat filters, but do not actually punish users.</SubHeading>
								<form.AppField
									name={"filters.dry"}
									children={(field) => {
										return <field.CheckboxField label={"Enable dry run mode"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									If discord is enabled, send filter match notices to the log channel.
								</SubHeading>
								<form.AppField
									name={"filters.pingDiscord"}
									children={(field) => {
										return <field.CheckboxField label={"Send discord notices on match"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									When the sum of warning weights issued to a user is greater than this value, take
									action against the user.
								</SubHeading>
								<form.AppField
									name={"filters.maxWeight"}
									children={(field) => {
										return <field.NumberField label={"Max Weight"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									How frequent warnings will be checked for users exceeding limits.
								</SubHeading>
								<form.AppField
									name={"filters.checkTimeout"}
									children={(field) => {
										return <field.NumberField label={"Check Frequency (seconds)"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									How long it takes for a users warning to expire after being matched.
								</SubHeading>
								<form.AppField
									name={"filters.matchTimeout"}
									children={(field) => {
										return <field.NumberField label={"Match Timeout"} />;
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
								<SubHeading>
									Enable automatic deletion of demos. This ignores demos that have been marked as
									archived.
								</SubHeading>
								<form.AppField
									name={"demo.cleanupEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable Scheduled Demo Cleanup"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Method used to determine what demos to delete.</SubHeading>
								<form.AppField
									name={"demo.strategy"}
									children={(field) => {
										return (
											<field.SelectDemoStrategyField
												label={"Cleanup Strategy"}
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
								<SubHeading>
									When using the percent free strategy, defined how much free space should be retained
									on the demo mount/volume.
								</SubHeading>
								<form.AppField
									name={"demo.cleanupMinPct"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Minimum percent free space to retain"}
												min={1}
												max={100}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									The mount point that demos are stored. Used to determine free space.
								</SubHeading>
								<form.AppField
									name={"demo.cleanupMount"}
									children={(field) => {
										return <field.TextField label={"Mount point to check for free space"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									When using the count deletion strategy, this is the maximum number of demos to keep.
								</SubHeading>
								<form.AppField
									name={"demo.countLimit"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Max amount of demos to keep"}
												min={0}
												max={1000000}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									This url should point to an instance of
									https://github.com/leighmacdonald/tf2_demostats. This is used to pull stats & player
									steamids out of demos that are fetched.
								</SubHeading>
								<form.AppField
									name={"demo.parserUrl"}
									children={(field) => {
										return <field.TextField label={"URL for demo parsing submissions"} />;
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
								<SubHeading>Enabled/Disable patreon integrations</SubHeading>
								<form.AppField
									name={"patreon.enabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable Patreon Integration"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enables integration into the website. Enables: Donate button, Account Linking.
								</SubHeading>
								<form.AppField
									name={"patreon.integrationsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable website integrations"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Your patron client ID</SubHeading>
								<form.AppField
									name={"patreon.clientId"}
									children={(field) => {
										return <field.TextField label={"Client ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Patreon app client secret</SubHeading>
								<form.AppField
									name={"patreon.clientSecret"}
									children={(field) => {
										return <field.TextField label={"Client Secret"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Access token</SubHeading>
								<form.AppField
									name={"patreon.creatorAccessToken"}
									children={(field) => {
										return <field.TextField label={"Access Token"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Refresh token</SubHeading>
								<form.AppField
									name={"patreon.creatorRefreshToken"}
									children={(field) => {
										return <field.TextField label={"Refresh Token"} />;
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
								<SubHeading>Enabled or disable all discord integration.</SubHeading>
								<form.AppField
									name={"discord.enabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable discord integration"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enabled the discord bot integration. This is self-hosted within the app. You can
									create a discord application{" "}
									<Link href={"https://discord.com/developers/applications?new_application=true"}>
										here
									</Link>
									.
								</SubHeading>
								<form.AppField
									name={"discord.botEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Discord Bot"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enables integrations into the website. Enables: Showing Join Discord button, Account
									Linking.
								</SubHeading>
								<form.AppField
									name={"discord.integrationsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable website integrations"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Your discord application ID.</SubHeading>
								<form.AppField
									name={"discord.appId"}
									children={(field) => {
										return <field.TextField label={"Discord app ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Your discord app secret.</SubHeading>
								<form.AppField
									name={"discord.appSecret"}
									children={(field) => {
										return <field.TextField label={"Discord bot app secret"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									The unique ID for your permanent discord link. This is only the unique string at the
									end if an invitation url: https://discord.gg/&lt;XXXXXXXXX&gt;, not the entire url.
								</SubHeading>
								<form.AppField
									name={"discord.linkId"}
									children={(field) => {
										return <field.TextField label={"Invite link ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Bot authentication token.</SubHeading>
								<form.AppField
									name={"discord.token"}
									children={(field) => {
										return <field.TextField label={"Discord Bot Token"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									This is the guild id of your discord server. With discoed developer mode enabled,
									right-click on the server title and select "Copy ID" to get the guild ID.
								</SubHeading>
								<form.AppField
									name={"discord.guildId"}
									children={(field) => {
										return <field.TextField label={"Discord guild ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									This should be a private channel. It's the default log channel and is used as the
									default for other channels if their id is empty.
								</SubHeading>
								<form.AppField
									name={"discord.logChannelId"}
									children={(field) => {
										return <field.TextField label={"Log channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<form.AppField
									name={"discord.publicLogChannelEnable"}
									children={(field) => {
										return <field.CheckboxField label={"Enable public log channel"} />;
									}}
								/>
								<SubHeading>
									Whether or not to enable public notices for less sensitive log events.
								</SubHeading>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									What role to include when pinging for certain events being sent.
								</SubHeading>
								<form.AppField
									name={"discord.modPingRoleId"}
									children={(field) => {
										return <field.TextField label={"Mod ping role ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Public log channel ID.</SubHeading>
								<form.AppField
									name={"discord.publicLogChannelId"}
									children={(field) => {
										return <field.TextField label={"Public log channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									A channel to send match logs to. This can be very large and spammy, so it's
									generally best to use a separate channel, but not required.
								</SubHeading>
								<form.AppField
									name={"discord.publicMatchLogChannelId"}
									children={(field) => {
										return <field.TextField label={"Public match log channel ID"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									A channel to send in-game kick voting. This can be very noisy, so it's generally
									best to use a separate channel, but not required.
								</SubHeading>
								<form.AppField
									name={"discord.voteLogChannelId"}
									children={(field) => {
										return <field.TextField label={"Vote log channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Output in-game chat messages logs.</SubHeading>
								<form.AppField
									name={"discord.chatLogEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField label={"Send chat and connect messages to Discord"} />
										);
									}}
								/>
								<form.AppField
									name={"discord.chatLogChannelId"}
									children={(field) => {
										return <field.TextField label={"In game chat log channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Chat filter warning notices. Falls back to the word filter log channel when empty.
								</SubHeading>
								<form.AppField
									name={"discord.chatFilterWarnLogChannelId"}
									children={(field) => {
										return <field.TextField label={"Chat filter warn log channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>New appeals and appeal messages are shown here.</SubHeading>
								<form.AppField
									name={"discord.appealLogChannelId"}
									children={(field) => {
										return <field.TextField label={"Appeal changelog channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									A channel to send match logs to. This can be very large and spammy, so it's
									generally best to use a separate channel, but not required. This only shows steam
									based bans.
								</SubHeading>
								<form.AppField
									name={"discord.banLogChannelId"}
									children={(field) => {
										return <field.TextField label={"New ban log channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Show new forum activity. This includes threads, new messages, message deletions.
								</SubHeading>
								<form.AppField
									name={"discord.forumLogChannelId"}
									children={(field) => {
										return <field.TextField label={"Forum activity log channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									A channel to send notices to when a user triggers a word filter.
								</SubHeading>
								<form.AppField
									name={"discord.wordFilterLogChannelId"}
									children={(field) => {
										return <field.TextField label={"Word filter log channel ID"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									A channel to send notices to when a user is kicked either from being banned or
									denied entry while already in a banned state.
								</SubHeading>
								<form.AppField
									name={"discord.kickLogChannelId"}
									children={(field) => {
										return <field.TextField label={"Kick log channel ID"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>A channel which shows player server seeding requests.</SubHeading>
								<form.AppField
									name={"discord.seedChannelId"}
									children={(field) => {
										return <field.TextField label={"Seed request channel ID"} />;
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
								<SubHeading>What logging level to use.</SubHeading>
								<form.AppField
									name={"log.level"}
									children={(field) => {
										return (
											<field.SelectLevelField
												label={"Log Level"}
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
								<SubHeading>If supplied, save log output to this file as well as stdout.</SubHeading>
								<form.AppField
									name={"log.file"}
									children={(field) => {
										return <field.TextField label={"Log file"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Enables logging for incoming HTTP requests.</SubHeading>
								<form.AppField
									name={"log.httpEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable HTTP request logs"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Enables OpenTelemetry support (span id/trace id).</SubHeading>
								<form.AppField
									name={"log.httpOtelEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable OpenTelemetry Support"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>What logging level to use for HTTP requests.</SubHeading>
								<form.AppField
									name={"log.httpLevel"}
									children={(field) => {
										return (
											<field.SelectLevelField
												label={"HTTP Log Level"}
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
								<SubHeading>Enables the download and usage of geolocation tools.</SubHeading>
								<form.AppField
									name={"geoLocation.enabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable geolocation services"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Your ip2location API key.</SubHeading>
								<form.AppField
									name={"geoLocation.token"}
									children={(field) => {
										return <field.TextField label={"API Key"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Path to store downloaded databases.</SubHeading>
								<form.AppField
									name={"geoLocation.cachePath"}
									children={(field) => {
										return <field.TextField label={"Database download cache path"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									How often gbans automatically re-downloads and imports the geo databases. Setting
									this to 0 disables automatic updates, in which case use the Update Database button
									above (or `gbans refresh location`) manually.
								</SubHeading>
								<form.AppField
									name={"geoLocation.updateIntervalDays"}
									children={(field) => {
										return (
											<field.NumberField
												label={"Auto update interval (days)"}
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
										return <field.TextField label={"Path to store assets"} />;
									}}
								/>
								<SubHeading>Path to store all assets. Path is relative to gbans binary.</SubHeading>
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
										return <CheckboxField label={"Enable SDR networking mode"} />;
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
								<SubHeading>
									Enabled the downloading and parsing of{" "}
									<a href="https://github.com/sapphonie/StAC-tf2">StAC</a> logs.
								</SubHeading>
								<form.AppField
									name={"anticheat.enabled"}
									children={(field) => {
										return (
											<field.CheckboxField
												label={"Enable anticheat log downloading & features"}
											/>
										);
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Action to take when a trigger occurs</SubHeading>
								<form.AppField
									name={"anticheat.action"}
									children={(field) => {
										return (
											<field.SelectActionField
												label={"Punishment Strategy"}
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
								<SubHeading>Duration of the punishment</SubHeading>
								<form.AppField
									name={"anticheat.duration"}
									children={(field) => {
										return <field.NumberField label={"Duration"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum number of silent aim detections</SubHeading>
								<form.AppField
									name={"anticheat.maxAimSnaps"}
									children={(field) => {
										return <field.NumberField label={"max_aim_snap"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum number of psilent detections</SubHeading>
								<form.AppField
									name={"anticheat.maxPsilent"}
									children={(field) => {
										return <field.NumberField label={"max_psilent"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum number of consectutive perfect bhop detections</SubHeading>
								<form.AppField
									name={"anticheat.maxBhop"}
									children={(field) => {
										return <field.NumberField label={"max_bhop"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum number of fake angle detections</SubHeading>
								<form.AppField
									name={"anticheat.maxFakeAng"}
									children={(field) => {
										return <field.NumberField label={"max_fake_ang"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum cmds spam</SubHeading>
								<form.AppField
									name={"anticheat.maxCmdNum"}
									children={(field) => {
										return <field.NumberField label={"max_cmd_num"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum number of connections from the same ip.</SubHeading>
								<form.AppField
									name={"anticheat.maxTooManyConnections"}
									children={(field) => {
										return <field.NumberField label={"max_too_many_connections"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum number of cheat cvars</SubHeading>
								<form.AppField
									name={"anticheat.maxCheatCvar"}
									children={(field) => {
										return <field.NumberField label={"max_cheat_cvar"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum number of out-of-bounds vars</SubHeading>
								<form.AppField
									name={"anticheat.maxOobVar"}
									children={(field) => {
										return <field.NumberField label={"max_oob_var"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Maximum number of invalid user commands.</SubHeading>
								<form.AppField
									name={"anticheat.maxInvalidUserCmd"}
									children={(field) => {
										return <field.NumberField label={"max_invalid_user_cmd"} />;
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
								<SubHeading>
									Enable the use of SSH/SCP for downloading demos from a remote server.
								</SubHeading>
								<form.AppField
									name={"ssh.enabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable SSH downloader"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>SSH username</SubHeading>
								<form.AppField
									name={"ssh.username"}
									children={(field) => {
										return <field.TextField label={"SSH username"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									SSH port to use. This assumes all servers are configured using the same port.
								</SubHeading>
								<form.AppField
									name={"ssh.port"}
									children={(field) => {
										return <field.NumberField label={"SSH port"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Path to your private key if using key based authentication.</SubHeading>
								<form.AppField
									name={"ssh.privateKeyPath"}
									children={(field) => {
										return <field.TextField label={"Path to private key"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Password when using standard auth. Passphrase to unlock the private key when using
									key auth.
								</SubHeading>
								<form.AppField
									name={"ssh.password"}
									children={(field) => {
										return <field.TextField label={"SSH/Private key password"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>How often to connect to remove systems and check for demos.</SubHeading>
								<form.AppField
									name={"ssh.updateInterval"}
									children={(field) => {
										return <field.NumberField label={"Check frequency (seconds)"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>Connection timeout.</SubHeading>
								<form.AppField
									name={"ssh.timeout"}
									children={(field) => {
										return <field.NumberField label={"Connection timeout (seconds)"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Format for generating a path to look for demos. Use <kbd>%s</kbd> as a substitution
									for the short server name. Example: <kbd>~/srcds-%s/tf/stv_demos/complete</kbd>
								</SubHeading>
								<form.AppField
									name={"ssh.demoPathFmt"}
									children={(field) => {
										return <field.TextField label={"Path format for retrieving demos"} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Format for generating a path to look for stac anticheat logs. Use <kbd>%s</kbd> as a
									substitution for the short server name.{" "}
									<kbd>~/srcds-%s/tf/addons/sourcemod/logs/stac</kbd>
								</SubHeading>
								<form.AppField
									name={"ssh.stacPathFmt"}
									children={(field) => {
										return <field.TextField label={"Path format for retrieving stac logs"} />;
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
								<SubHeading>
									Comma separated list of authorized keys which can access these resources. If no keys
									are specified, access will be granted to everyone. Append key to query with{" "}
									<kbd>&key=value</kbd>
								</SubHeading>
								<form.AppField
									name={"exports.authorizedKeys"}
									children={(field) => {
										return <field.TextField label={"Authorized Keys (comma separated)."} />;
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enable exporting of a TF2 Bot Detector compatible player list. Only exports users
									banned with the cheater reason.
								</SubHeading>
								<form.AppField
									name={"exports.bdEnabled"}
									children={(field) => {
										return (
											<field.CheckboxField label={"Enable tf2 bot detector compatible export"} />
										);
									}}
								/>
							</Grid>
							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Enable exporting of a SRCDS banned_user.cfg compatible player list. Only exports
									users banned with the cheater reason.
								</SubHeading>
								<form.AppField
									name={"exports.valveEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable srcds formatted ban list"} />;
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
								<SubHeading>
									Disable validation for OpenID responses. Do not enable this on a live site.
								</SubHeading>
								<form.AppField
									name={"debug.skipOpenIdValidation"}
									children={(field) => {
										return <field.CheckboxField label={"Skip OpenID validation"} />;
									}}
								/>
							</Grid>

							<Grid size={{ xs: 12 }}>
								<SubHeading>
									Add this additional address to all known servers to start receiving log events. Make
									sure you set up port forwarding.
								</SubHeading>
								<form.AppField
									name={"debug.addRconLogAddress"}
									children={(field) => {
										return (
											<field.TextField
												label={"Extra log_address"}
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
								<SubHeading>Process demos and calculate game stats.</SubHeading>
								<form.AppField
									name={"general.statsEnabled"}
									children={(field) => {
										return <field.CheckboxField label={"Enable Game Stats"} />;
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
										return <field.TextField label={"Cron schedule"} placeholder={"5 0 * * *"} />;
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
