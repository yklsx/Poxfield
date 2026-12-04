import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

describe("repository development scope", () => {
  it("excludes manual annotation datasets, tools, routes, and commands", () => {
    const removedPaths = [
      "tests/golden-decks",
      "src/lib/golden-deck-labels.ts",
      "src/lib/golden-label-store.ts",
      "src/lib/workflow/synergy-candidate-evaluation.ts",
      "src/app/admin/golden-labels",
      "src/app/api/admin/golden-labels",
      "scripts/prepare-golden-deck-labels.ts",
      "scripts/validate-golden-deck-labels.ts",
      "scripts/check-s20-online.ts",
    ];

    for (const relativePath of removedPaths) {
      expect(fs.existsSync(path.join(root, relativePath)), relativePath).toBe(false);
    }

    const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(Object.keys(packageJson.scripts).filter((name) => name.startsWith("golden:"))).toEqual([]);
    expect(packageJson.scripts).not.toHaveProperty("s20:check");
  });
});
