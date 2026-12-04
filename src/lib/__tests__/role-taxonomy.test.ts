import { describe, expect, it } from "vitest";
import {
  ROLE_TAXONOMY_V1,
  getRoleAncestors,
  semanticCardRoleSchema,
} from "@/lib/workflow/role-taxonomy";

describe("RoleTaxonomy@1", () => {
  it("exposes stable tree leaves and derives their ancestors deterministically", () => {
    expect(ROLE_TAXONOMY_V1.version).toBe("1.0.0");
    expect(semanticCardRoleSchema.parse("interaction.counter.spell")).toBe(
      "interaction.counter.spell",
    );
    expect(getRoleAncestors("interaction.counter.spell")).toEqual([
      "interaction",
      "interaction.counter",
    ]);
    expect(getRoleAncestors("interaction.removal.board-wipe")).toEqual([
      "interaction",
      "interaction.removal",
    ]);
  });

  it("allows model output to use leaves only, never parent categories", () => {
    expect(semanticCardRoleSchema.safeParse("interaction").success).toBe(false);
    expect(semanticCardRoleSchema.safeParse("interaction.removal").success).toBe(false);
    expect(ROLE_TAXONOMY_V1.leafIds).not.toContain("interaction");
    expect(ROLE_TAXONOMY_V1.leafIds).not.toContain("interaction.removal");
  });

  it("keeps every leaf connected to declared parent nodes", () => {
    const nodeIds = new Set(ROLE_TAXONOMY_V1.nodes.map((node) => node.id));
    for (const leaf of ROLE_TAXONOMY_V1.leafIds) {
      expect(nodeIds.has(leaf)).toBe(true);
      for (const ancestor of getRoleAncestors(leaf)) {
        expect(nodeIds.has(ancestor)).toBe(true);
      }
    }
  });
});
