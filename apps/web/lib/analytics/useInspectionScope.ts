import useHousehold from "@/lib/api/household/useHousehold";
import { useServiceAnalytics } from "@/lib/api/service-analytics/useServiceAnalytics";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";

import { useAnalyticsConsent } from "./consent";

/** Read the shell's answers without fetching. This key is local to the mounted review. */
export function useInspectionScope() {
  const consent = useAnalyticsConsent();
  const service = useServiceAnalytics({ enabled: false });
  const household = useHousehold({ enabled: false });
  const owner = household.data?.members.find((member) => member.role === "owner");
  if (
    !isAnalyticsEnabled() ||
    consent !== "granted" ||
    !service.isSuccess ||
    !service.data.available ||
    !service.data.enabled ||
    !service.data.distinctId ||
    household.isError
  ) return null;
  return [service.data.distinctId, owner?.appuserKey].join("/");
}
