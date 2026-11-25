import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findProblems, findTemplateProblems } from "../scripts/check-workflows.mts";

const httpNode = (headers: { name: string; value: string }[]) => ({
  name: "Call",
  parameters: { sendHeaders: true, headerParameters: { parameters: headers } },
});

describe("check-workflows (R30)", () => {
  it("passes on the real workflows and credentials template", () => {
    for (const file of readdirSync("n8n/workflows").filter((f) => f.endsWith(".json"))) {
      const workflow = JSON.parse(readFileSync(`n8n/workflows/${file}`, "utf8"));
      expect(findProblems(file, workflow)).toEqual([]);
    }
    const template = JSON.parse(readFileSync("n8n/init/credentials.template.json", "utf8"));
    expect(findTemplateProblems("template", template)).toEqual([]);
  });

  it("fails on a hardcoded secret in a header", () => {
    const problems = findProblems("fixture.json", {
      nodes: [httpNode([{ name: "X-LendLoop-Signature", value: "v1=abc123" }])],
    });
    expect(problems).toEqual([
      expect.stringMatching(/header X-LendLoop-Signature has a literal value/),
    ]);
  });

  it("allows a header computed by an expression", () => {
    const nodes = [httpNode([{ name: "Authorization", value: "=Bearer {{ $json.token }}" }])];
    expect(findProblems("fixture.json", { nodes })).toEqual([]);
  });

  it("fails on a Discord webhook URL, key-shaped strings, credential data and pinned data", () => {
    const problems = findProblems("fixture.json", {
      nodes: [
        {
          name: "Post",
          parameters: {
            url: "https://discord.com/api/webhooks/123456789/abc-def",
            jsCode: `const key = "${"ab".repeat(32)}";`,
          },
          credentials: { smtp: { id: "x", name: "Mail", data: { password: "hunter2" } } },
        },
      ],
      pinData: { Post: [{ json: { email: "someone@example.com" } }] },
    });
    expect(problems.join("\n")).toMatch(/pinned execution data/);
    expect(problems.join("\n")).toMatch(/Discord webhook URL/);
    expect(problems.join("\n")).toMatch(/shaped like a secret/);
    expect(problems.join("\n")).toMatch(/credential smtp carries data/);
  });

  it("fails on a real value in the credentials template", () => {
    const problems = findTemplateProblems("template", [
      { name: "Signing", data: { hmacSecret: "0123456789abcdef" } },
    ]);
    expect(problems).toHaveLength(1);
  });
});
