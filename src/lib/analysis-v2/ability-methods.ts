import { ROLE_FACET_METHODS } from "@/lib/workflow/semantic-contracts";
import { createSemanticArtifactHash } from "@/lib/workflow/semantic-cache";
import { abilityDescriptionSchema } from "./ability-contracts";

/** A shared ontology extension, not output normalization or a per-card compatibility alias. */
export const ABILITY_EFFECT_METHODS = [...new Set([
  ...ROLE_FACET_METHODS,
  ...abilityDescriptionSchema.shape.outputs.element.shape.method.options,
])].sort();
export const ABILITY_EFFECT_TAXONOMY = {
  version: "ability-effect-methods@1",
  contentHash: createSemanticArtifactHash(ABILITY_EFFECT_METHODS),
  methods: ABILITY_EFFECT_METHODS,
} as const;
