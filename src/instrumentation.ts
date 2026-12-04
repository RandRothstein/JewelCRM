export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.JOBS_ENABLED === "true") {
      const { startJobScheduler } = await import("@/lib/job-scheduler");
      startJobScheduler();
    }
    if (process.env.NJM_SYNC_ENABLED === "true") {
      const { startNjmSyncScheduler } = await import("@/lib/job-scheduler");
      startNjmSyncScheduler();
    }
  }
}
