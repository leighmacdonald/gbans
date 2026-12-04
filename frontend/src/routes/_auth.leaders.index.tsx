import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_auth/leaders/")({
	beforeLoad: () => {
		throw redirect({ to: "/leaders/overall" });
	},
});
