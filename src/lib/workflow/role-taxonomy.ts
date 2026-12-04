import { z } from "zod";

export const ROLE_TAXONOMY_LEAF_IDS = [
  "mana.land",
  "mana.ramp.land",
  "mana.ramp.rock",
  "mana.ramp.dork",
  "mana.ramp.ritual",
  "mana.ramp.treasure",
  "mana.ramp.cost-reduction",
  "mana.fixing",
  "card-access.advantage.draw",
  "card-access.advantage.impulse",
  "card-access.advantage.engine",
  "card-access.selection.cantrip",
  "card-access.selection.loot-rummage",
  "card-access.selection.topdeck",
  "card-access.tutor.unrestricted",
  "card-access.tutor.restricted",
  "card-access.tutor.land",
  "interaction.counter.spell",
  "interaction.counter.ability",
  "interaction.removal.spot",
  "interaction.removal.board-wipe",
  "interaction.hate.graveyard",
  "interaction.hate.permanent",
  "protection.single",
  "protection.team",
  "protection.stack",
  "recursion.to-hand",
  "recursion.to-battlefield",
  "recursion.cast-from-graveyard",
  "engine.token",
  "engine.sacrifice-outlet",
  "engine.graveyard-enabler",
  "engine.trigger-amplifier",
  "engine.copy",
  "engine.blink",
  "engine.cheat-into-play",
  "denial.stax",
  "denial.tax",
  "denial.discard",
  "denial.land.spot",
  "denial.land.mass",
  "win-plan.finisher",
  "win-plan.combo-piece",
  "win-plan.payoff",
  "win-plan.enabler",
  "win-plan.alternate-win-condition",
  "utility.threat",
  "utility.other",
] as const;

export const semanticCardRoleSchema = z.enum(ROLE_TAXONOMY_LEAF_IDS);
export type SemanticCardRole = z.infer<typeof semanticCardRoleSchema>;

export type RoleTaxonomyNode = {
  id: string;
  parentId: string | null;
  kind: "branch" | "leaf";
};

function ancestorsForId(id: string): string[] {
  const parts = id.split(".");
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("."));
}

function buildNodes(): RoleTaxonomyNode[] {
  const leafIds = new Set<string>(ROLE_TAXONOMY_LEAF_IDS);
  const ids = new Set<string>();
  for (const leaf of ROLE_TAXONOMY_LEAF_IDS) {
    ids.add(leaf);
    for (const ancestor of ancestorsForId(leaf)) ids.add(ancestor);
  }
  return [...ids]
    .sort((left, right) => left.localeCompare(right))
    .map((id) => {
      const separator = id.lastIndexOf(".");
      return Object.freeze({
        id,
        parentId: separator === -1 ? null : id.slice(0, separator),
        kind: leafIds.has(id) ? "leaf" as const : "branch" as const,
      });
    });
}

export const ROLE_TAXONOMY_V1 = Object.freeze({
  taxonomyId: "commander-card-role",
  version: "1.0.0",
  outputPolicy: Object.freeze({
    modelEmitsLeavesOnly: true,
    requiredPrimaryRoles: 1,
    maximumSecondaryRoles: 3,
  }),
  sources: Object.freeze([
    Object.freeze({
      project: "DeckFlow",
      license: "Apache-2.0",
      revision: "ebcd320a63324889d49582db26a029ba378980e7",
      path: "DeckFlow.Web/Services/PromptBuilders/Analysis/ClaudeAnalysisPromptVariant.cs",
      sha256: "2d1c70b243d7f8de40e43415b90ec059a1a6aa7da03842f23244dddf2fe337e1",
      influence: "Functional role category prompt baseline.",
    }),
    Object.freeze({
      project: "Commander Builder",
      license: "MIT",
      revision: "dab3995b6440e8f14c686949863d0bc7f8fa30f7",
      path: "src/commander_builder/staples.py",
      sha256: "43d289de36e879a5a31d56ac9bbf2b3098587af7efa8c87013eecf1ef7330017",
      influence: "Coarse role classifier and role-count cross-check.",
    }),
  ]),
  leafIds: Object.freeze([...ROLE_TAXONOMY_LEAF_IDS]),
  nodes: Object.freeze(buildNodes()),
});

const roleTaxonomyNodeIds = new Set(ROLE_TAXONOMY_V1.nodes.map((node) => node.id));

export const roleTaxonomyNodeIdSchema = z.string().refine(
  (value) => roleTaxonomyNodeIds.has(value),
  { message: "Role selector must be a declared RoleTaxonomy@1 node." },
);
export type RoleTaxonomyNodeId = z.infer<typeof roleTaxonomyNodeIdSchema>;

export function getRoleAncestors(role: SemanticCardRole): string[] {
  return ancestorsForId(semanticCardRoleSchema.parse(role));
}
