import { useCallback, useEffect, useId, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CLOSED_DATES_KEY, ClosedDate, parseClosedDates } from "@/lib/closedDates";

export async function fetchClosedDates(): Promise<ClosedDate[]> {
  const { data, error } = await supabase
    .from("site_settings").select("value").eq("key", CLOSED_DATES_KEY).maybeSingle();
  if (error) throw error;
  return parseClosedDates(data?.value);
}

/** Special closed days, kept up to date while the page is open. */
export function useClosedDates() {
  const [closedDates, setClosedDates] = useState<ClosedDate[]>([]);
  const channelId = useId();

  const refresh = useCallback(async () => {
    try {
      setClosedDates(await fetchClosedDates());
    } catch (error) {
      console.error("Error loading closed dates:", error);
    }
  }, []);

  useEffect(() => {
    refresh();
    const channel = supabase
      .channel(`closed_dates_${channelId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "site_settings", filter: `key=eq.${CLOSED_DATES_KEY}` },
        () => refresh(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [refresh, channelId]);

  return { closedDates, refresh };
}
