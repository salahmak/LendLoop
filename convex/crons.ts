import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Deliveries n8n accepted but never finished get a fresh attempt (KTD7).
crons.interval("sweep stale deliveries", { minutes: 5 }, internal.outbox.sweepStale, {});

export default crons;
