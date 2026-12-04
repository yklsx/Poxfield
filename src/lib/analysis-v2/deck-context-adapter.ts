import { assembleDeckContextOutput, createDeckContextBatchSchema, deckContextOutputSchema, S20_CONTEXT_MANIFEST, validateDeckContextBatch, validateDeckContextInput, validateDeckContextOutput } from "./deck-context";
export const deckContextFrozenAdapter = {
  nodeId: "S-20", nodeVersion: S20_CONTEXT_MANIFEST.version, parseInput: validateDeckContextInput, batchSchema: createDeckContextBatchSchema,
  nodeSchema: () => deckContextOutputSchema, validateBatch: validateDeckContextBatch, assemble: assembleDeckContextOutput, validateNode: validateDeckContextOutput,
};
