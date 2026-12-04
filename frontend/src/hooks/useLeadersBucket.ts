import { useQuery } from "@connectrpc/connect-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { buckets } from "../rpc/stats/v1/stats-StatsService_connectquery.ts";

type LeadersSearch = {
	statsBucketId?: number;
};

// The leaders pages share one stats group. It lives in the active page's
// statsBucketId search param and falls back to the default group once the
// bucket list has loaded.
export function useLeadersBucket() {
	const location = useLocation();
	const navigate = useNavigate();

	const { data: bucketResp, isLoading } = useQuery(buckets);
	const enabledBuckets = useMemo(
		() => (bucketResp?.buckets ?? []).filter((bucket) => bucket.isEnabled),
		[bucketResp],
	);
	const defaultBucketID = useMemo(
		() => bucketResp?.buckets.find((bucket) => bucket.isDefault)?.statsBucketId,
		[bucketResp],
	);

	const search = location.search as LeadersSearch;
	const bucketID = search.statsBucketId ?? defaultBucketID;

	const setBucket = useCallback(
		async (statsBucketID: number) => {
			await navigate({
				to: location.pathname,
				search: { ...search, statsBucketId: statsBucketID },
			});
		},
		[navigate, location.pathname, search],
	);

	return {
		bucketID,
		setBucket,
		enabledBuckets,
		isLoadingBuckets: isLoading,
	};
}
