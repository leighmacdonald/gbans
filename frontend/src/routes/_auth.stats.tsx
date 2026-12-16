import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { useMutation, useQuery } from "@connectrpc/connect-query";
import BarChartIcon from "@mui/icons-material/BarChart";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import EmojiEventsIcon from "@mui/icons-material/EmojiEvents";
import GroupIcon from "@mui/icons-material/Group";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Stack from "@mui/material/Stack";
import { alpha, useTheme } from "@mui/material/styles";
import MuiTextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import Grid from "@mui/system/Grid";
import type { DateView } from "@mui/x-date-pickers/models";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect, stripSearchParams, useNavigate } from "@tanstack/react-router";
import { format, subDays, subYears } from "date-fns";
import {
	createMRTColumnHelper,
	type MRT_ColumnFiltersState,
	type MRT_ColumnPinningState,
	type MRT_PaginationState,
	type MRT_SortingState,
	useMaterialReactTable,
} from "material-react-table";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import z from "zod/v4";
import { CompactNumber } from "../component/CompactNumber.tsx";
import { ErrorDetails } from "../component/ErrorDetails.tsx";
import { PersonCell } from "../component/PersonCell.tsx";
import type { CellProps, RowProps } from "../component/table/cellRenderers.tsx";
import {
	createDefaultTableOptions,
	makeSchemaDefaults,
	makeSchemaState,
	type OnChangeFn,
} from "../component/table/options.ts";
import { SortableTable } from "../component/table/SortableTable.tsx";
import { useAppForm } from "../contexts/formContext.tsx";
import { renderTableError } from "../error.tsx";
import { useAuth } from "../hooks/useAuth.ts";
import { useUserFlashCtx } from "../hooks/useUserFlashCtx.ts";
import { FilterSchema } from "../rpc/database/query/v1/filter_pb.ts";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import {
	type OverallStats,
	QueryStatsRequestSchema,
	TimeBucket,
	Variant,
	type VariantStats,
} from "../rpc/stats/v1/stats_pb.ts";
import { buckets, queryStats, refreshStats, weaponList } from "../rpc/stats/v1/stats-StatsService_connectquery.ts";
import { classList } from "../tf2.tsx";
import { logErr } from "../util/errors.ts";
import { ensureFeatureEnabled } from "../util/features.ts";
import { enumValues } from "../util/lists.ts";
import { humanCount, toTitleCase } from "../util/strings.ts";
import { friendlyWeaponName } from "../util/weapons.ts";

const defaultValues = { ...makeSchemaDefaults({ defaultColumn: "rank" }) };
const validateSearch = z
	.object({
		timeBucket: z.enum(TimeBucket).optional().default(TimeBucket.ALLTIME),
		statsBucketId: z.number().optional(),
		time: z.coerce.date().optional().default(subDays(new Date(), 1)),
		variant: z.enum(Variant).optional().default(Variant.OVERALL_UNSPECIFIED),
		variantKey: z.string().optional(),
	})
	.extend(makeSchemaState("rank").shape);

export const Route = createFileRoute("/_auth/stats")({
	component: StatsComponent,
	beforeLoad: ({ context }) => {
		ensureFeatureEnabled(context.appInfo.statsEnabled);
		if (!context.auth?.hasPermission(Permission.STATS_READ)) {
			throw redirect({ to: "/permission" });
		}
	},
	validateSearch,
	search: {
		middlewares: [stripSearchParams(defaultValues)],
	},
	head: ({ match }) => ({
		meta: match.context.meta({ title: "Game Stats", description: "Global game statistics." }),
	}),
});

// Rows arrive as VariantStats (weapons/classes) or OverallStats (global
// leaderboards) depending on the selected variant. Both share the displayed
// stat fields; overall-only fields are read through OverallStats below.
type StatRow = VariantStats | OverallStats;

const columnHelper = createMRTColumnHelper<StatRow>();
const defaultOptions = createDefaultTableOptions<StatRow>();

const rankCell = ({ cell }: CellProps<number>) => <Typography> #{cell.getValue()}</Typography>;

const playerCell = ({ row }: RowProps<StatRow>) => (
	<PersonCell
		avatarHash={row.original.player?.avatarHash ?? ""}
		personaName={row.original.player?.name ?? row.original.player?.steamId ?? ""}
		steamId={row.original.player?.steamId ?? ""}
	/>
);

const compactCell = ({ cell }: CellProps) => <CompactNumber value={cell.getValue()} />;

const headshotsCell = ({ row }: RowProps<StatRow>) => (
	<Typography>
		<CompactNumber value={row.original.headshots} /> (<CompactNumber value={row.original.headshotKills} />)
	</Typography>
);

const backstabsCell = ({ row }: RowProps<StatRow>) => (
	<Typography>
		<CompactNumber value={row.original.backstabs} /> (<CompactNumber value={row.original.backstabKills} />)
	</Typography>
);

function StatsComponent() {
	const theme = useTheme();
	const search = Route.useSearch();
	const navigate = useNavigate();
	const [selectedVariant, setSelectedVariant] = useState(search.variant ?? Variant.OVERALL_UNSPECIFIED);
	const { profile, hasPermission } = useAuth();
	const { sendFlash } = useUserFlashCtx();
	const queryClient = useQueryClient();

	// The "Find Player" search: the canonical SteamID64 (as a string) of the
	// player to locate in the current window. It is local state only — it
	// drives the query and the jump/highlight, and is never written to the URL.
	const [searchPlayer, setSearchPlayer] = useState("");
	// Bumped on every explicit search (form submit or the rank chip) so
	// re-searching the same player in the same window re-runs the one-shot
	// jump below.
	const [searchSeq, setSearchSeq] = useState(0);
	// One-shot jump target: the SteamID of the row to scroll into view and
	// flash once it is part of the loaded rows. Driven by both the "Your Rank"
	// button and the player search.
	const [jumpTarget, setJumpTarget] = useState<string | null>(null);
	// The brief row flash after a successful jump.
	const [flashRow, setFlashRow] = useState(false);
	// The last (player, window, attempt) key the search has already handled,
	// so the one-shot side effects fire exactly once per search.
	const handledSearchRef = useRef("");

	// The local selection drives the Filter By dropdown before submit; keep it
	// in sync when the URL search params change (submit, back/forward).
	useEffect(() => {
		setSelectedVariant(search.variant ?? Variant.OVERALL_UNSPECIFIED);
	}, [search.variant]);
	const [selectedTimeBucket, setSelectedTimeBucket] = useState(search.timeBucket ?? TimeBucket.DAILY);

	// The date picker adapts to the selected range for the same reason.
	useEffect(() => {
		setSelectedTimeBucket(search.timeBucket ?? TimeBucket.DAILY);
	}, [search.timeBucket]);

	// Date selection granularity follows the time range: picking a day makes
	// no sense for a yearly leaderboard. MUI has no week picker, so weekly
	// uses a day picker (any day resolves to its week).
	const dateConfig = useMemo((): {
		label: string;
		views?: DateView[];
		openTo?: DateView;
		disabled?: boolean;
		helperText?: string;
	} => {
		switch (selectedTimeBucket) {
			case TimeBucket.YEARLY:
				return { label: "Year", views: ["year"], openTo: "year" };
			case TimeBucket.MONTHLY:
				return { label: "Month", views: ["year", "month"], openTo: "month" };
			case TimeBucket.WEEKLY:
				return { label: "Week Of", helperText: "Any day within the week" };
			case TimeBucket.ALLTIME:
				return { label: "Date", disabled: true, helperText: "Not used for all-time" };
			default:
				return { label: "Day" };
		}
	}, [selectedTimeBucket]);
	const refreshMutation = useMutation(refreshStats, {
		onSuccess: (resp) => {
			sendFlash("success", `Refreshed ${resp.refreshedViews.length} stats views`);
			queryClient.invalidateQueries();
		},
		onError: (e) => {
			logErr(e);
			sendFlash("error", "Stats refresh failed");
		},
	});

	const {
		data: variantKeys,
		isLoading: isLoadingVariantKeys,
		isError: isErrorVariantKeys,
	} = useQuery(weaponList, {});

	const { data: statBuckets, isLoading: isLoadingStatBuckets, isError: isErrorStatBuckets } = useQuery(buckets, {});

	// No explicit bucket in the URL means the default bucket (casual).
	const defaultBucketId = useMemo(() => {
		return statBuckets?.buckets.find((bucket) => bucket.isDefault)?.statsBucketId;
	}, [statBuckets]);
	const effectiveBucketId = search.statsBucketId ?? defaultBucketId;

	const qOpts = useMemo(() => {
		const sort = search.sorting?.find((sort) => sort);
		return create(QueryStatsRequestSchema, {
			statsBucketId: effectiveBucketId ?? 1,
			timeBucket: search.timeBucket ?? TimeBucket.ALLTIME,
			time: timestampFromDate(search.time ?? subDays(new Date(), 1)),
			variant: search.variant ?? Variant.OVERALL_UNSPECIFIED,
			variantKey: search.variantKey ?? "",
			steamId: searchPlayer || undefined,
			filter: create(FilterSchema, {
				limit: String(search.pagination?.pageSize ?? 25),
				desc: sort ? sort.desc : false,
				offset: String(search.pagination ? search.pagination.pageIndex * search.pagination.pageSize : 0),
				orderBy: sort ? sort.id : "rank",
			}),
		});
	}, [search, effectiveBucketId, searchPlayer]);

	const { data, isLoading, isError, error, isRefetching } = useQuery(queryStats, qOpts, {
		enabled: !isLoadingStatBuckets && !isErrorStatBuckets && !isLoadingVariantKeys && !isErrorVariantKeys,
		retry: false,
	});

	const weaponOptions = useMemo(() => {
		return (variantKeys?.weapons ?? []).toSorted();
	}, [variantKeys]);

	// Class options are static; weapon options come from the server. Never
	// fall back to the class list for weapons: an empty/failed weapon list
	// must render empty, not the wrong items.
	const filterOptions = useMemo(() => {
		switch (selectedVariant) {
			case Variant.WEAPONS:
				return weaponOptions;
			case Variant.CLASSES:
				return classList;
			default:
				return [];
		}
	}, [weaponOptions, selectedVariant]);

	const setSorting: OnChangeFn<MRT_SortingState> = useCallback(
		async (updater) => {
			await navigate({
				to: Route.fullPath,
				search: {
					...search,
					sorting: typeof updater === "function" ? updater(search.sorting ?? []) : updater,
				},
			});
		},
		[search, navigate],
	);

	const setColumnFilters: OnChangeFn<MRT_ColumnFiltersState> = useCallback(
		async (updater) => {
			await navigate({
				to: Route.fullPath,
				search: {
					...search,
					columnFilters: typeof updater === "function" ? updater(search.columnFilters ?? []) : updater,
				},
			});
		},
		[search, navigate],
	);

	const setPagination: OnChangeFn<MRT_PaginationState> = useCallback(
		async (updater) => {
			await navigate({
				to: Route.fullPath,
				search: {
					...search,
					pagination:
						typeof updater === "function"
							? updater(search.pagination ?? { pageIndex: 0, pageSize: 50 })
							: updater,
				},
			});
		},
		[search, navigate],
	);

	// The player column stays pinned on the left; other columns remain
	// user-pinnable.
	const [columnPinning, setColumnPinning] = useState<MRT_ColumnPinningState>({
		left: ["player"],
		right: [],
	});
	const onColumnPinningChange: OnChangeFn<MRT_ColumnPinningState> = useCallback((updater) => {
		setColumnPinning((old) => {
			const next = typeof updater === "function" ? updater(old) : updater;
			const left = next.left ?? [];
			return {
				left: left.includes("player") ? left : ["player", ...left],
				right: next.right ?? [],
			};
		});
	}, []);

	const bucketName = useMemo(() => {
		return statBuckets?.buckets.find((b) => b.statsBucketId === effectiveBucketId)?.bucketName ?? "All Groups";
	}, [effectiveBucketId, statBuckets]);

	// Only enabled buckets are selectable; disabled ones (1ku/mge/dodgeball)
	// stay queryable via direct links.
	const enabledBuckets = useMemo(() => {
		return (statBuckets?.buckets ?? []).filter((b) => b.isEnabled);
	}, [statBuckets]);

	const periodLabel = useMemo(() => {
		switch (search.timeBucket) {
			case TimeBucket.WEEKLY:
				return "Weekly";
			case TimeBucket.MONTHLY:
				return "Monthly";
			case TimeBucket.YEARLY:
				return "Yearly";
			case TimeBucket.ALLTIME:
				return "All-Time";
			default:
				return "Daily";
		}
	}, [search.timeBucket]);

	const variantLabel = useMemo(() => {
		var base = "Overall";
		switch (search.variant) {
			case Variant.KILLS:
				base = "Kills";
				break;
			case Variant.HEALING:
				base = "Healing";
				break;
			case Variant.WEAPONS:
				base = "Weapons";
				break;
			case Variant.CLASSES:
				base = "Classes";
				break;
			default:
				base = "Overall";
				break;
		}
		if ((search.variant === Variant.WEAPONS || search.variant === Variant.CLASSES) && search.variantKey) {
			return `${base} · ${friendlyWeaponName(search.variantKey)}`;
		}
		return base;
	}, [search.variant, search.variantKey]);

	const title = useMemo(() => {
		return `${periodLabel} ${toTitleCase(bucketName)} Leaders`;
	}, [periodLabel, bucketName]);

	// Weapon/class icon for the heading, only when a specific one is selected.
	// Weapons without a downloaded icon hide the image via onError.
	const variantIconUrl = useMemo(() => {
		if (!search.variantKey) {
			return null;
		}
		if (search.variant === Variant.WEAPONS) {
			const suffix = theme.palette.mode === "dark" ? "_light" : "";

			return `/weapons/${search.variantKey}${suffix}.png`;
		}
		if (search.variant === Variant.CLASSES) {
			return `/classes/${search.variantKey}.png`;
		}
		return null;
	}, [search.variant, search.variantKey, theme.palette.mode]);

	const rows: StatRow[] = useMemo(() => {
		return (data?.statContainer.value?.stats ?? []) as StatRow[];
	}, [data]);

	const leader = useMemo(() => {
		// Rows are ordered by (rank, steam_id), so the head of the first page
		// is the best-ranked player. Rank 1 can be absent from the filtered
		// leaderboard when the top player has not met the view's minimum.
		return rows[0];
	}, [rows]);

	const leaderText = useMemo(() => {
		if (!leader) {
			return "";
		}
		if (search.variant === Variant.HEALING) {
			return `leads with ${humanCount(Number(leader.healing))} healing`;
		}
		const killsText = `leads with ${humanCount(Number(leader.kills))} kills`;
		if (search.variant === Variant.WEAPONS || search.variant === Variant.CLASSES) {
			return killsText;
		}
		return `${killsText} · ${humanCount(Number((leader as OverallStats).points))} points`;
	}, [leader, search.variant]);

	const playerCount = useMemo(() => {
		return Number(data?.count ?? 0);
	}, [data]);

	// The backend resolves the rank against the full window, so it is shown
	// even when the user's row is outside the loaded page.
	const myRank = useMemo(() => {
		return Number(data?.myRank ?? 0);
	}, [data]);

	// myIndex is the user's exact 0-based row position in the full result
	// set; rank alone cannot locate the page while players are tied.
	const myIndex = useMemo(() => {
		return Number(data?.myIndex ?? 0);
	}, [data]);

	// The backend resolves the searched player's rank and row index against
	// the full window, so both are known even when the player's row is outside
	// the loaded page. 0 when the player has no stats in the window.
	const playerRank = useMemo(() => {
		return Number(data?.playerRank ?? 0);
	}, [data]);

	const playerIndex = useMemo(() => {
		return Number(data?.playerIndex ?? 0);
	}, [data]);

	// The row that stays subtly highlighted: the searched player while a
	// search is active, otherwise the signed-in user's row.
	const highlightSteamId = searchPlayer || profile.steamId;

	const tableRef = useRef<HTMLDivElement>(null);

	const jumpToMyRow = useCallback(async () => {
		const pageSize = search.pagination?.pageSize ?? 25;
		// myIndex is exact; fall back to the rank-derived position when it is
		// missing (only possible for an older backend, ties aside).
		const index = myIndex > 0 ? myIndex : myRank - 1;
		const maxPage = Math.max(0, Math.ceil(playerCount / pageSize) - 1);
		const pageIndex = Math.min(Math.max(0, Math.floor(index / pageSize)), maxPage);
		setJumpTarget(profile.steamId);
		if (pageIndex !== search.pagination?.pageIndex) {
			await navigate({
				to: Route.fullPath,
				search: { ...search, pagination: { pageIndex, pageSize } },
			});
		}
	}, [search, navigate, myIndex, myRank, playerCount, profile.steamId]);

	// One-shot: once the page containing the jump target's row has loaded,
	// scroll the table into view and flash it.
	useEffect(() => {
		if (!jumpTarget || !rows.some((row) => row.player?.steamId === jumpTarget)) {
			return;
		}
		setJumpTarget(null);
		tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
		setFlashRow(true);
	}, [rows, jumpTarget]);

	// Kept separate so rows refetches cannot cancel the flash early.
	useEffect(() => {
		if (!flashRow) {
			return;
		}
		const timer = setTimeout(() => setFlashRow(false), 3000);
		return () => clearTimeout(timer);
	}, [flashRow]);

	// Identifies the current stats window (bucket, range, date, variant) so
	// the one-shot search effects re-arm when the user moves to a new window.
	const windowKey = useMemo(() => {
		return [
			effectiveBucketId ?? 0,
			search.timeBucket,
			search.time?.toISOString() ?? "",
			search.variant,
			search.variantKey ?? "",
		].join(":");
	}, [effectiveBucketId, search.timeBucket, search.time, search.variant, search.variantKey]);

	// Player search state machine: the response for the current window carries
	// the searched player's full-window rank and row index. While a search is
	// active, page straight to the player's row (when needed) and mark it for
	// the scroll/flash above. `data` always belongs to the current request
	// (the query key includes the window and the steam id), so a window
	// change can never act on a stale response. searchSeq is part of the key
	// so an explicit re-search (same player, same window) re-runs the jump.
	useEffect(() => {
		if (!searchPlayer || !data) {
			return;
		}
		const key = `${searchPlayer}:${windowKey}:${searchSeq}`;
		if (playerRank === 0) {
			if (handledSearchRef.current !== key) {
				handledSearchRef.current = key;
				sendFlash("error", "This player has no stats in the selected window");
			}
			return;
		}
		if (handledSearchRef.current === key) {
			return;
		}
		const pageSize = search.pagination?.pageSize ?? 25;
		const maxPage = Math.max(0, Math.ceil(playerCount / pageSize) - 1);
		const pageIndex = Math.min(Math.max(0, Math.floor(playerIndex / pageSize)), maxPage);
		if (pageIndex !== (search.pagination?.pageIndex ?? 0)) {
			// The page containing the player is not loaded yet; navigate there
			// and let this effect re-run once that page's data arrives.
			void navigate({
				to: Route.fullPath,
				search: { ...search, pagination: { pageIndex, pageSize } },
			});
			return;
		}
		if (rows.some((row) => row.player?.steamId === searchPlayer)) {
			handledSearchRef.current = key;
			setJumpTarget(searchPlayer);
		}
	}, [
		data,
		rows,
		searchPlayer,
		searchSeq,
		windowKey,
		playerRank,
		playerIndex,
		playerCount,
		search,
		navigate,
		sendFlash,
	]);

	const columns = useMemo(() => {
		const isOverall = search.variant !== Variant.WEAPONS && search.variant !== Variant.CLASSES;
		return [
			columnHelper.accessor("rank", {
				header: "#",
				size: 50,
				grow: false,
				enableSorting: true,
				enableColumnFilter: false,
				Cell: rankCell,
			}),

			columnHelper.accessor("player", {
				header: "Player",
				enableColumnFilter: false,
				enableSorting: false,
				enablePinning: true,
				grow: false,

				Cell: playerCell,
			}),

			...(isOverall
				? [
						columnHelper.accessor((row) => (row as OverallStats).points ?? "", {
							id: "points",
							header: "Points",
							size: 110,
							grow: false,
							enableSorting: false,
							enableColumnFilter: false,
							Cell: compactCell,
						}),
					]
				: []),

			columnHelper.accessor("kills", {
				header: "Kills",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),

			columnHelper.accessor("assists", {
				header: "Assts",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),

			columnHelper.accessor("deaths", {
				header: "Deaths",
				size: 110,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("damage", {
				header: "Damage",
				size: 110,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("damageTaken", {
				header: "DT",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("healing", {
				header: "Healing",
				size: 110,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("dominations", {
				header: "Doms",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("dominated", {
				header: "Domd",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("airshots", {
				header: "Airshots",
				size: 120,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("headshots", {
				header: "HS (K)",
				size: 110,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: headshotsCell,
			}),
			columnHelper.accessor("backstabs", {
				header: "BS (K)",
				size: 110,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: backstabsCell,
			}),

			columnHelper.accessor("wasHeadshot", {
				header: "Was HS",
				size: 110,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("wasBackstabbed", {
				header: "Was BS",
				size: 110,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("drops", {
				header: "Drops",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),

			columnHelper.accessor("nearFullChargeDeath", {
				header: "NFCD",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("chargesUber", {
				header: "Ubers",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("chargesKritz", {
				header: "Kritz",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("chargesVacc", {
				header: "Vacc",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
			columnHelper.accessor("chargesQuickfix", {
				header: "Qf",
				size: 100,
				grow: false,
				enableSorting: false,
				enableColumnFilter: false,
				Cell: compactCell,
			}),
		];
	}, [search.variant]);

	const table = useMaterialReactTable({
		...defaultOptions,
		columns,
		data: rows,
		rowCount: Number(data ? data.count : 0),
		enableFilters: false,
		enableColumnActions: false,
		state: {
			columnFilters: search.columnFilters,
			columnPinning,
			isLoading: isLoading || isRefetching,
			pagination: search.pagination,
			showAlertBanner: isError,
			showProgressBars: isRefetching,
			sorting: search.sorting,
		},
		initialState: {
			...defaultOptions.initialState,
			columnVisibility: {
				rank: true,
				steamID: true,
				kills: true,
				assists: true,
				deaths: true,
			},
		},
		manualFiltering: true,
		manualPagination: true,
		manualSorting: true,
		enableColumnPinning: true,
		onColumnFiltersChange: setColumnFilters,
		onColumnPinningChange,
		onPaginationChange: setPagination,
		onSortingChange: setSorting,
		muiTableBodyRowProps: ({ row }) =>
			row.original.player?.steamId === highlightSteamId
				? {
						// The sx function receives the theme object itself, not a
						// { theme } wrapper.
						sx: (theme) => ({
							backgroundColor: alpha(theme.palette.primary.main, flashRow ? 0.4 : 0.18),
							boxShadow: flashRow ? `inset 0 0 0 2px ${theme.palette.primary.main}` : undefined,
							transition: "background-color 300ms ease, box-shadow 300ms ease",
							"&:hover": { backgroundColor: alpha(theme.palette.primary.main, 0.3) },
						}),
					}
				: {},
		muiToolbarAlertBannerProps: renderTableError(error),
	});

	const form = useAppForm({
		onSubmit: async ({ value }) => {
			// The player search is local-only state: it drives the query and
			// the jump/highlight, but is never written to the URL.
			const steamId = (value.steamId ?? "").trim();
			if (steamId && !/^\d{17}$/.test(steamId)) {
				// SteamIDField only settles on a canonical SteamID64 for valid
				// ids; anything else was not resolved and cannot be searched.
				sendFlash("error", "Could not resolve that Steam ID");
			} else {
				setSearchPlayer(steamId);
				if (steamId) {
					// A new search attempt; re-arms the one-shot jump above.
					setSearchSeq((seq) => seq + 1);
				}
			}
			const variantKey = value.variantKey ?? "";
			if ((value.variant === Variant.WEAPONS || value.variant === Variant.CLASSES) && variantKey.trim() === "") {
				sendFlash("error", value.variant === Variant.CLASSES ? "Select a class" : "Select a weapon");

				return;
			}
			// The select yields the option value as a string and the url schema
			// expects a number under statsBucketId.
			const statsBucketId = Number(value.statsBucketId);

			await navigate({
				to: "/stats",
				search: {
					...search,
					...(Number.isFinite(statsBucketId) && statsBucketId > 0 ? { statsBucketId } : {}),
					variant: value.variant,
					timeBucket: value.timeBucket,
					time: value.time,
					variantKey,
				},
			});
		},
		defaultValues: {
			statsBucketId: effectiveBucketId,
			variant: search.variant,
			timeBucket: search.timeBucket,
			time: search.time,
			variantKey: search.variantKey,
			steamId: "",
		},
	});

	// The default bucket (is_default, "casual") only resolves once the buckets
	// query has loaded, which is after the form's initial values are set. Fill
	// the dropdown with it then, unless the URL already pins an explicit bucket
	// or the user has already chosen one.
	useEffect(() => {
		if (search.statsBucketId == null && defaultBucketId != null && form.state.values.statsBucketId == null) {
			form.setFieldValue("statsBucketId", defaultBucketId);
		}
	}, [defaultBucketId, search.statsBucketId, form]);

	if (isError) {
		return <ErrorDetails error={error} />;
	}
	const showVariantKey = selectedVariant === Variant.WEAPONS || selectedVariant === Variant.CLASSES;
	return (
		<Grid container spacing={2}>
			<Grid size={{ xs: 12 }}>
				<Paper sx={{ padding: 2.5, overflow: "hidden" }}>
					<Stack spacing={1.5}>
						<Stack
							direction={{ xs: "column", sm: "row" }}
							spacing={1}
							sx={{ justifyContent: "space-between", alignItems: { sm: "flex-start" } }}
						>
							<Box>
								<Typography variant="overline" color="textSecondary" sx={{ letterSpacing: 1.5 }}>
									Game Stats
								</Typography>
								<Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
									{variantIconUrl && (
										<Box
											sx={{
												width: 64,
												height: 44,
												display: "flex",
												alignItems: "center",
												justifyContent: "center",
												flexShrink: 0,
											}}
										>
											<Box
												component="img"
												src={variantIconUrl}
												alt=""
												onError={(e) => {
													e.currentTarget.parentElement?.style.setProperty("display", "none");
												}}
												sx={{
													maxWidth: "100%",
													maxHeight: "100%",
													objectFit: "contain",
													imageRendering: "pixelated",
												}}
											/>
										</Box>
									)}
									<Typography variant="h4" sx={{ fontWeight: 700, lineHeight: 1.1 }}>
										{title}
									</Typography>
								</Stack>
							</Box>
							<Stack
								direction="row"
								spacing={1.5}
								sx={{ alignItems: "center", flexShrink: 0, justifyContent: "flex-end" }}
							>
								{myRank > 0 && (
									<Tooltip title="Jump to your row in the table">
										<Button
											variant="text"
											onClick={jumpToMyRow}
											sx={{
												display: "flex",
												flexDirection: "column",
												alignItems: "flex-start",
												gap: 0,
												padding: "4px 12px",
												"&:hover": { backgroundColor: "transparent", color: "primary.main" },
											}}
										>
											<Typography
												component="span"
												variant="overline"
												color="textSecondary"
												sx={{ letterSpacing: 1.5 }}
											>
												Your Rank
											</Typography>
											<Typography
												component="span"
												variant="h5"
												sx={{ fontWeight: 700, lineHeight: 1.1 }}
											>
												#{myRank}
											</Typography>
										</Button>
									</Tooltip>
								)}
								{searchPlayer && playerRank > 0 && (
									<Tooltip title="Jump to the searched player's row in the table">
										<Button
											variant="text"
											onClick={() => setSearchSeq((seq) => seq + 1)}
											sx={{
												display: "flex",
												flexDirection: "column",
												alignItems: "flex-start",
												gap: 0,
												padding: "4px 12px",
												"&:hover": { backgroundColor: "transparent", color: "primary.main" },
											}}
										>
											<Typography
												component="span"
												variant="overline"
												color="textSecondary"
												sx={{ letterSpacing: 1.5 }}
											>
												Player Rank
											</Typography>
											<Typography
												component="span"
												variant="h5"
												sx={{ fontWeight: 700, lineHeight: 1.1 }}
											>
												#{playerRank}
											</Typography>
										</Button>
									</Tooltip>
								)}
								{hasPermission(Permission.DEMO_ADMIN) && (
									<Button
										variant="outlined"
										size="small"
										disabled={refreshMutation.isPending}
										onClick={() => refreshMutation.mutate({})}
										sx={{ flexShrink: 0 }}
									>
										{refreshMutation.isPending ? "Refreshing…" : "Refresh Stats"}
									</Button>
								)}
							</Stack>
						</Stack>
						<Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
							<Chip
								icon={<GroupIcon />}
								label={toTitleCase(bucketName)}
								size="small"
								variant="outlined"
							/>
							<Chip
								icon={<CalendarMonthIcon />}
								label={
									search.timeBucket === TimeBucket.ALLTIME
										? periodLabel
										: `${periodLabel} · ${format(search.time ?? new Date(), "PPP")}`
								}
								size="small"
								variant="outlined"
							/>
							<Chip icon={<BarChartIcon />} label={variantLabel} size="small" variant="outlined" />
							<Chip
								icon={<EmojiEventsIcon />}
								label={`${humanCount(playerCount)} player${playerCount === 1 ? "" : "s"}`}
								size="small"
								variant="outlined"
							/>
						</Stack>
						{leader?.player && (
							<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
								<EmojiEventsIcon sx={{ color: "#ffd54f" }} fontSize="small" />
								<PersonCell
									avatarHash={leader.player.avatarHash ?? ""}
									personaName={leader.player.name ?? leader.player.steamId ?? ""}
									steamId={leader.player.steamId ?? ""}
								/>
								<Typography variant="body2" color="textSecondary">
									{leaderText}
								</Typography>
							</Stack>
						)}
					</Stack>
				</Paper>
			</Grid>
			<Grid size={{ xs: 12 }}>
				<Paper sx={{ padding: 2 }}>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							e.stopPropagation();
							await form.handleSubmit();
						}}
					>
						<Stack direction={"row"} spacing={2} useFlexGap sx={{ flexWrap: "wrap" }}>
							<Box sx={{ minWidth: 160, flex: "1 1 160px" }}>
								<form.AppField
									name={"statsBucketId"}
									children={(field) => {
										return (
											<field.SelectBucketField
												items={enabledBuckets}
												label="Stats Group"
												variant={"standard"}
												renderItem={(item) => {
													return (
														<MenuItem key={item.bucketName} value={item.statsBucketId}>
															{toTitleCase(item.bucketName)}
														</MenuItem>
													);
												}}
											/>
										);
									}}
								/>
							</Box>
							<Box sx={{ minWidth: 160, flex: "1 1 160px" }}>
								<form.AppField
									name={"timeBucket"}
									children={(field) => {
										return (
											<field.SelectStatsTimeBucketField
												items={enumValues(TimeBucket)}
												label="Time Range"
												variant={"standard"}
												handleChange={(e) => {
													setSelectedTimeBucket(e);
												}}
												renderItem={(item) => {
													return (
														<MenuItem key={item} value={item}>
															{toTitleCase(TimeBucket[item])}
														</MenuItem>
													);
												}}
											/>
										);
									}}
								/>
							</Box>
							<Box sx={{ minWidth: 200, flex: "1 1 200px" }}>
								<form.AppField
									name={"time"}
									children={(field) => {
										return (
											<field.DatePickerField
												label={dateConfig.label}
												views={dateConfig.views}
												openTo={dateConfig.openTo}
												disabled={dateConfig.disabled}
												disableFuture
												minDate={subYears(new Date(), 20)}
												helpText={dateConfig.helperText}
											/>
										);
									}}
								/>
							</Box>
							<Box sx={{ minWidth: 160, flex: "1 1 160px" }}>
								<form.AppField
									name={"variant"}
									children={(field) => {
										return (
											<field.SelectStatsVariantField
												items={enumValues(Variant)}
												label="Stat Type"
												variant={"standard"}
												handleChange={(e) => {
													setSelectedVariant(e);
													form.setFieldValue("variantKey", "");
												}}
												renderItem={(item) => {
													const v = item as Variant;
													return (
														<MenuItem key={v} value={v}>
															{toTitleCase(Variant[v])}
														</MenuItem>
													);
												}}
											/>
										);
									}}
								/>
							</Box>

							{showVariantKey && (
								<Box sx={{ minWidth: 200, flex: "1 1 200px" }}>
									<form.AppField
										name={"variantKey"}
										children={(field) => {
											return (
												<Autocomplete
													options={filterOptions}
													value={field.state.value ?? ""}
													onChange={(_, value) => {
														field.handleChange(value ?? "");
													}}
													getOptionLabel={(option) => friendlyWeaponName(option)}
													renderInput={(params) => (
														<MuiTextField
															{...params}
															label={
																selectedVariant === Variant.CLASSES ? "Class" : "Weapon"
															}
															variant="standard"
															placeholder={`Select a ${selectedVariant === Variant.CLASSES ? "class" : "weapon"}…`}
														/>
													)}
												/>
											);
										}}
									/>
								</Box>
							)}
							<Box sx={{ minWidth: 220, flex: "1 1 220px" }}>
								<form.AppField
									name={"steamId"}
									children={(field) => {
										return <field.SteamIDField label="Find Player" />;
									}}
								/>
							</Box>
						</Stack>
						<Stack direction={"row"} sx={{ justifyContent: "flex-end", marginTop: 2 }}>
							<form.AppForm>
								<form.SubmitButton label="Show Me" />
							</form.AppForm>
						</Stack>
					</form>
				</Paper>
			</Grid>
			<Grid size={{ xs: 12 }} ref={tableRef}>
				<SortableTable table={table} title={title} iconLeft={<EmojiEventsIcon />} />
			</Grid>
		</Grid>
	);
}
