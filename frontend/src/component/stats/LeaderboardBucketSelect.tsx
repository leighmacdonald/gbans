import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import type { Bucket } from "../../rpc/stats/v1/stats_pb.ts";

type LeaderboardBucketSelectProps = {
	buckets: Bucket[];
	value: number | undefined;
	onChange: (statsBucketID: number) => void;
	disabled?: boolean;
};

export function LeaderboardBucketSelect({ buckets, value, onChange, disabled }: LeaderboardBucketSelectProps) {
	return (
		<TextField
			select
			size="small"
			label="Stats group"
			value={value ?? ""}
			disabled={disabled}
			onChange={(event) => onChange(Number(event.target.value))}
			sx={{ minWidth: 180 }}
		>
			{buckets.map((bucket) => (
				<MenuItem key={bucket.statsBucketId} value={bucket.statsBucketId}>
					{bucket.bucketName}
				</MenuItem>
			))}
		</TextField>
	);
}
