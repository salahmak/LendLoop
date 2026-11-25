/**
 * Source of LendLoop's n8n workflows. Writes n8n/workflows/*.json, which
 * n8n-init imports with these fixed IDs (KTD13). Credentials are referenced by
 * ID and name only; their secrets come from env at import time (R30).
 *
 * After editing: `npm run n8n:build`, then rerun n8n-init.
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const out = join(import.meta.dirname, "workflows");
const ERROR_WORKFLOW = "llErrorHandler01";
const CONVEX_CALL = "llConvexCall0001";
const ADAPTER_EMAIL = "llAdapterEmail01";
const ADAPTER_DISCORD = "llAdapterDiscrd1";
const DELIVER = "llDeliver0000001";
// Convex HTTP actions on the compose network.
const CONVEX_URL = "http://convex-backend:3211";
// Credential IDs must match n8n/init/credentials.template.json.
const CRED_INBOUND = { id: "llCryptoInbound1", name: "LendLoop signature from Convex" };
const CRED_OUTBOUND = { id: "llCryptoOutbnd01", name: "LendLoop signature to Convex" };
const CRED_SMTP = { id: "llSmtpMailpit001", name: "Mailpit SMTP" };

function node(name, type, typeVersion, parameters, extra = {}) {
  return { parameters, name, type, typeVersion, ...extra };
}
const code = (name, jsCode, mode = "runOnceForAllItems") =>
  node(name, "n8n-nodes-base.code", 2, { mode, jsCode: jsCode.trim() });
/**
 * Runs another LendLoop workflow, passing the current items through: all at
 * once, or one run per item ("each").
 */
const callWorkflow = (name, workflowId, mode = "once") =>
  node(name, "n8n-nodes-base.executeWorkflow", 1.2, {
    workflowId: { __rl: true, mode: "id", value: workflowId },
    workflowInputs: { mappingMode: "defineBelow", value: {}, matchingColumns: [], schema: [] },
    mode,
    options: {},
  });
const callConvex = (name) => callWorkflow(name, CONVEX_CALL);
const subTrigger = () =>
  node("When called by another workflow", "n8n-nodes-base.executeWorkflowTrigger", 1.1, {
    inputSource: "passthrough",
  });

/** HMAC of `$json.canonical` with the n8n -> Convex key, as `$json.signature`. */
const signForConvex = () =>
  node(
    "Sign",
    "n8n-nodes-base.crypto",
    2,
    {
      action: "hmac",
      type: "SHA256",
      value: "={{ $json.canonical }}",
      dataPropertyName: "signature",
      encoding: "hex",
    },
    { credentials: { crypto: CRED_OUTBOUND } },
  );

/** Wires nodes; each entry is [from, to] or [from, to, fromOutputIndex]. */
function connect(pairs) {
  const c = {};
  for (const [from, to, index = 0] of pairs) {
    c[from] ??= { main: [] };
    while (c[from].main.length <= index) c[from].main.push([]);
    c[from].main[index].push({ node: to, type: "main", index: 0 });
  }
  return c;
}

/** A stable UUID-shaped node ID, so rebuilding does not churn the JSON. */
function nodeId(workflowId, nodeName) {
  const h = createHash("sha256").update(`${workflowId}/${nodeName}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function workflow(id, name, nodes, pairs, { errorWorkflow = true, settings = {} } = {}) {
  const wf = {
    id,
    name,
    nodes: nodes.map((n, i) => ({ ...n, id: nodeId(id, n.name), position: [i * 220, 300] })),
    connections: connect(pairs),
    active: false,
    settings: {
      executionOrder: "v1",
      ...(errorWorkflow ? { errorWorkflow: ERROR_WORKFLOW } : {}),
      ...settings,
    },
    pinData: {},
    tags: [],
  };
  writeFileSync(join(out, `${name}.json`), JSON.stringify(wf, null, 2) + "\n");
}

// ---------------------------------------------------------------------------
// lendloop-convex-call: signs one request to Convex's /n8n/* API (KTD8).
// Input items: { method, path, body? }. Output: Convex's JSON response.
workflow(
  CONVEX_CALL,
  "lendloop-convex-call",
  [
    subTrigger(),
    code(
      "Build signed string",
      `
// Convex verifies HMAC over "<timestamp>.<METHOD>.<path>.<raw body>".
const raw = $json.body === undefined ? "" : JSON.stringify($json.body);
const timestamp = String(Math.floor(Date.now() / 1000));
return {
  json: {
    method: $json.method,
    path: $json.path,
    raw,
    timestamp,
    canonical: [timestamp, $json.method, $json.path, raw].join("."),
  },
};
`,
      "runOnceForEachItem",
    ),
    signForConvex(),
    node("Call Convex", "n8n-nodes-base.httpRequest", 4.2, {
      method: "={{ $json.method }}",
      url: `=${CONVEX_URL}{{ $json.path }}`,
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: "X-LendLoop-Signature", value: "=v1={{ $json.signature }}" },
          { name: "X-LendLoop-Timestamp", value: "={{ $json.timestamp }}" },
        ],
      },
      sendBody: true,
      contentType: "raw",
      rawContentType: "application/json",
      body: "={{ $json.raw }}",
      options: { timeout: 10000 },
    }),
  ],
  [
    ["When called by another workflow", "Build signed string"],
    ["Build signed string", "Sign"],
    ["Sign", "Call Convex"],
  ],
  // A failure here fails the calling workflow, which reports it.
  { errorWorkflow: false },
);

// ---------------------------------------------------------------------------
// lendloop-deliver: one claim response in. Composes a channel-neutral message
// (R21), runs the adapter for its destination, writes the result back (R29).
// Used by the dispatcher and the daily overdue workflow.
workflow(
  DELIVER,
  "lendloop-deliver",
  [
    subTrigger(),
    code(
      "Compose message",
      `
// Refused claims stop here: someone else has this attempt, or it is done.
const claim = $input.first().json;
if (!claim.granted) return [];
const input = claim.input;
const d = input.data;
const day = (iso) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
  });
const tool = d.toolName ?? "a tool";
const other = d.counterpartFirstName ?? "your neighbor";
const dates = d.start ? \`\${day(d.start)} to \${day(d.end)}\` : "";
const due = d.end ? day(d.end) : "the end date";
const messages = {
  loan_requested: [\`\${other} wants to borrow your \${tool}\`,
    \`\${other} asked to borrow your \${tool} from \${dates}.\`, "Open LendLoop to approve or decline."],
  loan_approved: [\`\${other} approved your request for the \${tool}\`,
    \`You have the \${tool} booked from \${dates}.\`],
  loan_declined: [\`Your request for the \${tool} was declined\`,
    \`Your request for \${dates} was declined.\`],
  loan_auto_declined: [\`Your request for the \${tool} was declined\`,
    \`Someone else was approved for overlapping dates, so your request for \${dates} was declined.\`],
  loan_cancelled: [\`A loan for the \${tool} was cancelled\`,
    \`The loan for \${dates} is cancelled.\`],
  loan_picked_up: [\`You picked up the \${tool}\`,
    \`Please return it to \${other} by \${due}.\`],
  loan_returned: [\`The \${tool} is back with \${other}\`, "Thanks for returning it."],
  overdue_reminder: [\`The \${tool} was due back \${due}\`,
    \`Please return the \${tool} to \${other} as soon as you can.\`],
  tool_deleted: [\`The \${tool} is no longer listed\`,
    "The owner removed it, so your request was declined."],
  test_notification: ["Test notification from LendLoop",
    "If you can read this, LendLoop can reach you here."],
  tool_removed_by_admin: d.start
    ? [\`The \${tool} was removed by an admin\`, \`Your loan for \${dates} is cancelled.\`]
    : [\`Your \${tool} listing was removed by an admin\`, "It no longer appears on LendLoop."],
};
const [subject, ...lines] = messages[input.template] ?? ["An update from LendLoop", "Open LendLoop to see what changed."];
return [{ json: { ...input, message: { subject, lines } } }];
`,
    ),
    node("Route by channel", "n8n-nodes-base.switch", 3.2, {
      mode: "expression",
      numberOutputs: 2,
      output: "={{ $json.destination.email ? 0 : 1 }}",
    }),
    callWorkflow("Email adapter", ADAPTER_EMAIL),
    callWorkflow("Discord adapter", ADAPTER_DISCORD),
    code(
      "Result request",
      `
const { deliveryId, attempt } = $("Compose message").first().json;
const { delivered, errorCode } = $input.first().json;
return [{
  json: { method: "POST", path: "/n8n/deliveries/result", body: { deliveryId, attempt, delivered, errorCode } },
}];
`,
    ),
    callConvex("Write result"),
  ],
  [
    ["When called by another workflow", "Compose message"],
    ["Compose message", "Route by channel"],
    ["Route by channel", "Email adapter", 0],
    ["Route by channel", "Discord adapter", 1],
    ["Discord adapter", "Result request"],
    ["Email adapter", "Result request"],
    ["Result request", "Write result"],
  ],
  // A failure here fails the calling workflow, which reports it.
  { errorWorkflow: false },
);

// ---------------------------------------------------------------------------
// lendloop-dispatcher: verify, answer 202, claim, deliver (KTD14).
workflow(
  "llDispatcher0001",
  "lendloop-dispatcher",
  [
    node(
      "Convex event",
      "n8n-nodes-base.webhook",
      2.1,
      {
        httpMethod: "POST",
        path: "lendloop-events",
        responseMode: "responseNode",
        options: { rawBody: true },
      },
      { webhookId: "4b7f6c1e-2d3a-4e8b-9f10-6a5b4c3d2e1f" },
    ),
    code(
      "Read raw request",
      `
// The signature covers the exact bytes Convex sent, so verify the raw body.
const item = $input.first();
const raw = item.binary?.data
  ? (await this.helpers.getBinaryDataBuffer(0, "data")).toString("utf8")
  : "";
const timestamp = String(item.json.headers["x-lendloop-timestamp"] ?? "");
return [{
  json: {
    raw,
    timestamp,
    signature: String(item.json.headers["x-lendloop-signature"] ?? ""),
    canonical: [timestamp, "POST", "/webhook/lendloop-events", raw].join("."),
  },
}];
`,
    ),
    node(
      "Expected signature",
      "n8n-nodes-base.crypto",
      2,
      {
        action: "hmac",
        type: "SHA256",
        value: "={{ $json.canonical }}",
        dataPropertyName: "expected",
        encoding: "hex",
      },
      { credentials: { crypto: CRED_INBOUND } },
    ),
    code(
      "Check signature",
      `
// Constant-time compare, and reject timestamps more than 5 minutes off.
const crypto = require("crypto");
const { raw, timestamp, signature, expected } = $input.first().json;
const given = Buffer.from(signature);
const wanted = Buffer.from("v1=" + expected);
const fresh = /^\\d+$/.test(timestamp) && Math.abs(Date.now() / 1000 - Number(timestamp)) <= 300;
let payload = null;
if (fresh && given.length === wanted.length && crypto.timingSafeEqual(given, wanted)) {
  try { payload = JSON.parse(raw); } catch { payload = null; }
}
return [{ json: { valid: payload !== null, payload } }];
`,
    ),
    node("Valid?", "n8n-nodes-base.switch", 3.2, {
      mode: "expression",
      numberOutputs: 2,
      output: "={{ $json.valid ? 0 : 1 }}",
    }),
    node("Reject 401", "n8n-nodes-base.respondToWebhook", 1.1, {
      respondWith: "json",
      responseBody: '={"error":"unauthorized"}',
      options: { responseCode: 401 },
    }),
    node("Accept 202", "n8n-nodes-base.respondToWebhook", 1.1, {
      respondWith: "noData",
      options: { responseCode: 202 },
    }),
    code(
      "Claim request",
      `
const { deliveryId, attempt } = $input.first().json.payload;
return [{ json: { method: "POST", path: "/n8n/deliveries/claim", body: { deliveryId, attempt } } }];
`,
    ),
    callConvex("Claim"),
    callWorkflow("Deliver", DELIVER),
  ],
  [
    ["Convex event", "Read raw request"],
    ["Read raw request", "Expected signature"],
    ["Expected signature", "Check signature"],
    ["Check signature", "Valid?"],
    ["Valid?", "Accept 202", 0],
    ["Valid?", "Reject 401", 1],
    ["Accept 202", "Claim request"],
    ["Claim request", "Claim"],
    ["Claim", "Deliver"],
  ],
);

// ---------------------------------------------------------------------------
// adapter-email: adapter contract in, { delivered, errorCode? } out.
workflow(
  ADAPTER_EMAIL,
  "adapter-email",
  [
    subTrigger(),
    code(
      "Render email",
      `
// Every interpolated value is escaped, so names and tool names stay plain text.
const escape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const { recipient, destination, message } = $input.first().json;
const greeting = \`Hi \${recipient.firstName},\`;
return [{
  json: {
    to: destination.email,
    subject: String(message.subject).replace(/[\\r\\n]+/g, " "),
    text: [greeting, ...message.lines, "LendLoop"].join("\\n\\n"),
    html: [greeting, ...message.lines, "LendLoop"].map((l) => \`<p>\${escape(l)}</p>\`).join("\\n"),
  },
}];
`,
    ),
    node(
      "Send email",
      "n8n-nodes-base.emailSend",
      2.1,
      {
        fromEmail: "LendLoop <notifications@lendloop.local>",
        toEmail: "={{ $json.to }}",
        subject: "={{ $json.subject }}",
        emailFormat: "both",
        text: "={{ $json.text }}",
        html: "={{ $json.html }}",
        options: { appendAttribution: false },
      },
      {
        credentials: { smtp: CRED_SMTP },
        retryOnFail: true,
        maxTries: 3,
        waitBetweenTries: 2000,
        onError: "continueErrorOutput",
      },
    ),
    code("Delivered", `return [{ json: { delivered: true } }];`),
    code(
      "Not delivered",
      `
// Error codes must match vErrorCode in convex/schema.ts (KTD11).
// An SMTP server that said no answers with a 4xx/5xx reply code; anything
// else (DNS, refused or dropped connections, timeouts) means unreachable.
const error = String($input.first().json.error ?? "");
const rejected = /(^|\\s)[45]\\d\\d[\\s-]/.test(error);
return [{ json: { delivered: false, errorCode: rejected ? "CHANNEL_REJECTED" : "CHANNEL_UNREACHABLE" } }];
`,
    ),
  ],
  [
    ["When called by another workflow", "Render email"],
    ["Render email", "Send email"],
    ["Send email", "Delivered", 0],
    ["Send email", "Not delivered", 1],
  ],
);

// ---------------------------------------------------------------------------
// adapter-discord: the sealed step (KTD10). The webhook URL exists only inside
// the "Redeem and post" Code node: it is never a node output, never logged,
// and successful runs are not saved. Output: { delivered, errorCode? }.
workflow(
  ADAPTER_DISCORD,
  "adapter-discord",
  [
    subTrigger(),
    code(
      "Redeem request",
      `
// Signed like every n8n -> Convex call: "<timestamp>.POST.<path>.<raw body>".
const input = $input.first().json;
const raw = JSON.stringify({ ticket: input.destination.ticket });
const timestamp = String(Math.floor(Date.now() / 1000));
return [{
  json: { input, raw, timestamp, canonical: [timestamp, "POST", "/n8n/discord/redeem", raw].join(".") },
}];
`,
    ),
    signForConvex(),
    code(
      "Redeem and post",
      `
// Error codes must match vErrorCode in convex/schema.ts (KTD11). Every path
// returns only { delivered, errorCode }; nothing here may print or return the URL.
const { input, raw, timestamp, signature } = $input.first().json;
const outcome = (errorCode) => [{ json: errorCode ? { delivered: false, errorCode } : { delivered: true } }];

let url;
try {
  const res = await this.helpers.httpRequest({
    method: "POST",
    url: "${CONVEX_URL}/n8n/discord/redeem",
    body: raw,
    headers: {
      "Content-Type": "application/json",
      "X-LendLoop-Signature": "v1=" + signature,
      "X-LendLoop-Timestamp": timestamp,
    },
    returnFullResponse: true,
    ignoreHttpStatusErrors: true,
    timeout: 10000,
  });
  // 404: the ticket was already used, expired, or the webhook was removed.
  if (res.statusCode !== 200) return outcome("INVALID_DESTINATION");
  url = (typeof res.body === "string" ? JSON.parse(res.body) : res.body).url;
} catch {
  return outcome("UNKNOWN");
}
// Checked again here: n8n posts only to a Discord webhook, whatever Convex returned.
if (typeof url !== "string" || !/^https:\\/\\/(discord|discordapp)\\.com\\/api\\/webhooks\\/\\d{1,25}\\/[\\w-]{1,100}$/.test(url)) {
  return outcome("INVALID_DESTINATION");
}

// Names and tool names are user input: escape Discord markdown so they stay text.
const escape = (s) => String(s).replace(/[\\\\*_~\\x60|>#\\[\\]()]/g, "\\\\$&");
const { recipient, message } = input;
const content = [
  "**" + escape(message.subject) + "**",
  "Hi " + escape(recipient.firstName) + ",",
  ...message.lines.map(escape),
].join("\\n").slice(0, 2000);

try {
  const res = await this.helpers.httpRequest({
    method: "POST",
    url,
    // No @everyone, @here, role or user pings, whatever the text says.
    body: { content, allowed_mentions: { parse: [] } },
    json: true,
    returnFullResponse: true,
    ignoreHttpStatusErrors: true,
    timeout: 10000,
  });
  if (res.statusCode >= 200 && res.statusCode < 300) return outcome();
  // Rate limits and Discord outages are worth retrying; anything else is a refusal.
  return outcome(res.statusCode === 429 || res.statusCode >= 500 ? "CHANNEL_UNREACHABLE" : "CHANNEL_REJECTED");
} catch {
  return outcome("CHANNEL_UNREACHABLE");
}
`,
    ),
  ],
  [
    ["When called by another workflow", "Redeem request"],
    ["Redeem request", "Sign"],
    ["Sign", "Redeem and post"],
  ],
  { settings: { saveDataSuccessExecution: "none" } },
);

// ---------------------------------------------------------------------------
// lendloop-overdue-daily: one reminder per overdue loan per day (R27, AE6).
// Convex decides what is overdue and grants each (loan, day) claim once, so
// running this twice on the same day sends nothing new.
workflow(
  "llOverdueDaily01",
  "lendloop-overdue-daily",
  [
    node("Every day at 09:00", "n8n-nodes-base.scheduleTrigger", 1.2, {
      rule: { interval: [{ field: "days", triggerAtHour: 9 }] },
    }),
    node("Run now", "n8n-nodes-base.manualTrigger", 1, {}),
    code("Overdue request", `return [{ json: { method: "GET", path: "/n8n/overdue-loans" } }];`),
    // One item per overdue loan; no items when nothing is overdue.
    callConvex("Overdue loans"),
    code(
      "Reminder claim request",
      `
const { loanId, date } = $json;
return { json: { method: "POST", path: "/n8n/reminders/claim", body: { loanId, date } } };
`,
      "runOnceForEachItem",
    ),
    callConvex("Claim reminders"),
    callWorkflow("Deliver each", DELIVER, "each"),
  ],
  [
    ["Every day at 09:00", "Overdue request"],
    ["Run now", "Overdue request"],
    ["Overdue request", "Overdue loans"],
    ["Overdue loans", "Reminder claim request"],
    ["Reminder claim request", "Claim reminders"],
    ["Claim reminders", "Deliver each"],
  ],
);

// ---------------------------------------------------------------------------
// lendloop-error-handler: failed executions become workflowFailures (KTD11).
workflow(
  ERROR_WORKFLOW,
  "lendloop-error-handler",
  [
    node("Workflow failed", "n8n-nodes-base.errorTrigger", 1, {}),
    code(
      "Failure report",
      `
// Only a code, the workflow name and a short message leave n8n; Convex strips URLs.
const { execution = {}, workflow = {}, trigger = {} } = $input.first().json;
const error = execution.error ?? trigger.error ?? {};
return [{
  json: {
    method: "POST",
    path: "/n8n/failures",
    body: {
      workflowName: String(workflow.name ?? "unknown"),
      executionId: String(execution.id ?? \`trigger-\${Date.now()}\`),
      code: "WORKFLOW_FAILED",
      message: String(error.message ?? "").slice(0, 200),
    },
  },
}];
`,
    ),
    callConvex("Report to Convex"),
  ],
  [
    ["Workflow failed", "Failure report"],
    ["Failure report", "Report to Convex"],
  ],
  { errorWorkflow: false },
);

console.log(`n8n:build wrote workflows to ${out}`);
