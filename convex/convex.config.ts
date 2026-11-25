import { defineApp } from "convex/server";
import workpool from "@convex-dev/workpool/convex.config.js";

const app = defineApp();
// Outbound notification relay (KTD6): one pool for every delivery to n8n.
app.use(workpool, { name: "deliveryPool" });

export default app;
