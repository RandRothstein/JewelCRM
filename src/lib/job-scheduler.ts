import { runAllJobs } from "@/lib/jobs";
import { getSettingNumber } from "@/lib/settings";
import { syncJewelMasterBills } from "@/lib/njm-sync";

const state = globalThis as unknown as {
  jewelcrmJobTimer?: ReturnType<typeof setTimeout>;
  jewelcrmJobRunning?: boolean;
  jewelcrmNjmSyncTimer?: ReturnType<typeof setTimeout>;
};

/** In-process scheduler for single-server installs; re-reads the interval setting after every run. */
export function startJobScheduler() {
  if (state.jewelcrmJobTimer) return;
  const tick = async () => {
    if (!state.jewelcrmJobRunning) {
      state.jewelcrmJobRunning = true;
      try {
        const summary = await runAllJobs(null);
        console.log("[jobs]", JSON.stringify(summary));
      } catch (e) {
        console.error("[jobs] run failed", e);
      } finally {
        state.jewelcrmJobRunning = false;
      }
    }
    const minutes = await getSettingNumber("jobsIntervalMinutes", 15).catch(() => 15);
    state.jewelcrmJobTimer = setTimeout(tick, Math.max(1, minutes) * 60000);
  };
  state.jewelcrmJobTimer = setTimeout(tick, 30000);
  console.log("[jobs] scheduler started");
}

/** Independent periodic sync for Jewel Master bills and returns. */
export function startNjmSyncScheduler() {
  if (state.jewelcrmNjmSyncTimer) return;
  const minutes = Math.max(1, Number(process.env.NJM_SYNC_MINUTES) || 5);
  const tick = async () => {
    try {
      const summary = await syncJewelMasterBills(null);
      if (!summary.alreadyRunning) {
        console.log("[njm-sync]", JSON.stringify(summary));
      }
    } catch (e) {
      console.error("[njm-sync] run failed", (e as Error).message);
    }
    state.jewelcrmNjmSyncTimer = setTimeout(tick, minutes * 60000);
  };
  state.jewelcrmNjmSyncTimer = setTimeout(tick, 20000);
  console.log(`[njm-sync] scheduler started (every ${minutes}m)`);
}
