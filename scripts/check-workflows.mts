/**
 * Fails when an exported n8n workflow carries a secret (R30): a Discord
 * webhook URL, credential data, a hardcoded value in a sensitive header, or
 * a string shaped like a key. Credentials live only in n8n's encrypted store,
 * filled from .env at init; workflow JSON may reference them by id and name.
 *
 *   node scripts/check-workflows.mts            # checks n8n/workflows/*.json
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

type Node = {
  name: string;
  parameters?: Record<string, unknown>;
  credentials?: Record<string, Record<string, unknown>>;
};
type Workflow = { nodes?: Node[]; pinData?: Record<string, unknown> };

const DISCORD_WEBHOOK = /https?:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+/i;
const SENSITIVE_NAME = /authorization|signature|secret|token|api[-_]?key|cookie|password/i;
const KEY_SHAPED = [
  /\b[0-9a-f]{32,}\b/i, // hex keys and HMAC secrets
  /\b(?:sk|pk)_(?:test|live)_\w{8,}/, // Clerk and Stripe style keys
  /\bBearer\s+[\w.~+/-]{16,}/, // a pasted bearer token
];

/** Every string in a value, with its JSON path. */
function* strings(value: unknown, path: string): Generator<[string, string]> {
  if (typeof value === "string") yield [path, value];
  else if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) yield* strings(v, `${path}[${i}]`);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) yield* strings(v, `${path}.${k}`);
  }
}

/** Problems in one workflow, as readable lines; empty when it is clean. */
export function findProblems(file: string, workflow: Workflow): string[] {
  const problems: string[] = [];
  const add = (where: string, what: string) => problems.push(`${file} ${where}: ${what}`);

  if (workflow.pinData && Object.keys(workflow.pinData).length > 0) {
    add("pinData", "pinned execution data can hold real payloads; remove it");
  }

  for (const node of workflow.nodes ?? []) {
    const at = `node "${node.name}"`;
    for (const [type, ref] of Object.entries(node.credentials ?? {})) {
      const extra = Object.keys(ref).filter((k) => k !== "id" && k !== "name");
      if (extra.length > 0)
        add(at, `credential ${type} carries ${extra.join(", ")}; reference it by id and name only`);
    }

    const headers = (
      node.parameters?.headerParameters as { parameters?: { name: string; value: string }[] }
    )?.parameters;
    for (const header of headers ?? []) {
      if (SENSITIVE_NAME.test(header.name) && !String(header.value).includes("{{")) {
        add(at, `header ${header.name} has a literal value; compute it from a credential instead`);
      }
    }

    for (const [path, text] of strings(node.parameters, "parameters")) {
      if (DISCORD_WEBHOOK.test(text)) add(`${at} ${path}`, "contains a Discord webhook URL");
      if (KEY_SHAPED.some((re) => re.test(text)))
        add(`${at} ${path}`, "contains a string shaped like a secret");
    }
  }
  return problems;
}

/** The credentials template may only hold ${VAR} placeholders or empty values for secrets. */
export function findTemplateProblems(
  file: string,
  template: { name: string; data: Record<string, unknown> }[],
): string[] {
  const problems: string[] = [];
  for (const credential of template) {
    for (const [path, text] of strings(credential.data, "data")) {
      const placeholder = text === "" || /^\$\{[A-Z0-9_]+\}$/.test(text);
      if (SENSITIVE_NAME.test(path) && !placeholder) {
        problems.push(
          `${file} "${credential.name}" ${path}: use a \${VAR} placeholder, not a value`,
        );
      }
    }
  }
  return problems;
}

function main() {
  const dir = "n8n/workflows";
  const problems = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => findProblems(f, JSON.parse(readFileSync(join(dir, f), "utf8"))));
  const template = "n8n/init/credentials.template.json";
  problems.push(...findTemplateProblems(template, JSON.parse(readFileSync(template, "utf8"))));

  if (problems.length > 0) {
    console.error(problems.join("\n"));
    console.error(`\ncheck-workflows: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log("check-workflows: no secrets in workflow JSON or the credentials template");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
