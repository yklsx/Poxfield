import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import type { BasicAnalysisHandoffV9 } from "./basic-v2";

export type BasicSourceBindingInput = Pick<BasicAnalysisHandoffV9, "cardFacts"> & {
  intrinsicCapabilities: Pick<BasicAnalysisHandoffV9["intrinsicCapabilities"], "cards">;
};

export function bindAccessSource(
  basic: BasicSourceBindingInput,
  ref: { oracleId: string; definitionId: string },
) {
  const oracleId = ref.oracleId;
  const fact = basic.cardFacts.find((item) => item.oracleId === oracleId);
  const card = basic.intrinsicCapabilities.cards.find((item) => item.oracleId === oracleId);
  const selected = card?.abilities.find((binding) => binding.definitionId === ref.definitionId);
  if (
    !fact ||
    !card ||
    !selected ||
    card.profile.oracleId !== oracleId ||
    hash(card.profile) !== card.profileHash
  ) {
    throw new Error("Invalid bound access ability binding");
  }
  const bind = (pointer: string) => {
    const binding = card.abilities.find((item) => item.pointer === pointer);
    const ability = card.profile.abilities[Number(pointer.split("/")[2])];
    if (
      !binding ||
      !ability ||
      binding.key !== ability.abilityKey ||
      binding.definitionId !==
        "intrinsic:" +
          hash({
            semanticKey: card.semanticKey,
            profileHash: card.profileHash,
            key: binding.key,
            pointer,
          })
    ) {
      throw new Error("Invalid bound access ability binding");
    }
    const face = fact.faces.find((item) => item.faceIndex === ability.origin.faceIndex);
    if (!face) throw new Error("Missing bound access source face");
    const evidenceIds = ability.origin.lineIndexes.map((index) => {
      const line = face.abilityLines.find((item) => item.lineIndex === index);
      if (!line) throw new Error("Missing bound access evidence");
      return line.evidence.evidenceId;
    });
    return { binding, ability, face, evidenceIds };
  };
  const source = bind(selected.pointer);
  return { card, fact, source, bind };
}
