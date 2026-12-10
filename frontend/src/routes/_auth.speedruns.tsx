import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { Permission } from "../rpc/roles/v1/roles_pb.ts";
import { ensureFeatureEnabled } from "../util/features.ts";

export const Route = createFileRoute("/_auth/speedruns")({
	component: SpeedrunsLayout,
	beforeLoad: ({ context }) => {
		ensureFeatureEnabled(context.appInfo.speedrunsEnabled);
		if (!context.auth?.hasPermission(Permission.SPEEDRUN_READ)) {
			throw redirect({ to: "/permission" });
		}
	},
	head: ({ match }) => ({
		meta: match.context.meta({
			title: "1000 Uncles Speedruns",
			description: "Fastest recorded runs per map and mode.",
		}),
	}),
});

function SpeedrunsLayout() {
	return <Outlet />;
}
