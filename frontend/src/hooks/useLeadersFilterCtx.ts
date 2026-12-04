import { useContext } from "react";
import { LeadersFilterContext } from "../contexts/LeadersFilterContext.tsx";

export const useLeadersFilterCtx = () => useContext(LeadersFilterContext);
