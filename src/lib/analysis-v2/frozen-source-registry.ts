import { explicitFrozenNodeSelectionSchema, readSelectedFrozenNode, FrozenSelectionError } from "./frozen-node";
import { deckContextFrozenAdapter } from "./deck-context-adapter";
import { buildDeckContextRequests } from "./deck-context";
import { intrinsicMechanismFrozenAdapter } from "./intrinsic-mechanism-adapter";
import { buildIntrinsicMechanismRequests } from "./intrinsic-mechanism-analysis";
import { INDEPENDENT_ANALYSIS_NODE_CONFIG } from "./independent-node-adapters";

type IO = { read: (path: string) => string; exists: (path: string) => boolean };
// These are current explicit online-context candidates, not S-20/A-30 intrinsic
// preparation tracks. No new intrinsic syntax or automatic version migration.
const readers = {
  "S-20@7.0.0": (selection: unknown, io: IO) => readSelectedFrozenNode(selection, { ...io, adapter: deckContextFrozenAdapter, buildRequests: buildDeckContextRequests }),
  "S-22@5.2.0": (selection: unknown, io: IO) => readSelectedFrozenNode(selection, { ...io, adapter: intrinsicMechanismFrozenAdapter, buildRequests: buildIntrinsicMechanismRequests }),
  "S-23@2.0.0": (selection: unknown, io: IO) => readSelectedFrozenNode(selection, { ...io, ...INDEPENDENT_ANALYSIS_NODE_CONFIG["S-23"] }),
  "S-24@2.0.0": (selection: unknown, io: IO) => readSelectedFrozenNode(selection, { ...io, ...INDEPENDENT_ANALYSIS_NODE_CONFIG["S-24"] }),
  "A-31@2.1.0": (selection: unknown, io: IO) => readSelectedFrozenNode(selection, { ...io, ...INDEPENDENT_ANALYSIS_NODE_CONFIG["A-31"] }),
};

/** No filesystem discovery, latest pointer, production adapter or model invocation. */
export function verifyRegisteredFrozenNode(raw: unknown, io: IO) {
  const selection = explicitFrozenNodeSelectionSchema.parse(raw), key = `${selection.nodeId}@${selection.nodeVersion}`;
  if (!Object.hasOwn(readers, key)) throw new FrozenSelectionError("FROZEN_SELECTION_UNREGISTERED", `No explicit development verifier is registered for ${key}.`);
  return readers[key as keyof typeof readers](selection, io);
}
