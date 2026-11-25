import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({ cwd: process.cwd() });

async function restrictedImportErrors(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((m) => m.ruleId === "no-restricted-imports");
}

describe("access-layer lint rule (KTD3)", () => {
  it("rejects a raw mutation import outside the access layer", async () => {
    const errors = await restrictedImportErrors(
      'import { mutation } from "./_generated/server";\nexport const x = mutation;\n',
      "convex/fixture.ts",
    );
    expect(errors).toHaveLength(1);
  });

  it("rejects raw query and action imports from nested folders", async () => {
    const errors = await restrictedImportErrors(
      'import { query, action } from "../_generated/server";\nexport const x = [query, action];\n',
      "convex/lib/fixture.ts",
    );
    expect(errors).toHaveLength(2);
  });

  it("allows internal builders", async () => {
    const errors = await restrictedImportErrors(
      'import { internalMutation, httpAction } from "./_generated/server";\nexport const x = [internalMutation, httpAction];\n',
      "convex/fixture.ts",
    );
    expect(errors).toHaveLength(0);
  });

  it("allows the access layer itself", async () => {
    const errors = await restrictedImportErrors(
      'import { mutation, query } from "../_generated/server";\nexport const x = [mutation, query];\n',
      "convex/lib/access.ts",
    );
    expect(errors).toHaveLength(0);
  });
});
