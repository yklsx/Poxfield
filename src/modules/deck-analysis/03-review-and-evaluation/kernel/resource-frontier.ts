export const INTEGER_RESOURCE_FRONTIER_POLICY = Object.freeze({
  version: "IntegerResourceFrontier@1",
  coordinates: "safe-integer",
  order: "lexicographic-max",
  ties: "first-input",
  groups: "exact",
});

/** Exact product-order maxima. Groups are incomparable; duplicate vectors keep
 * their first input witness. The comparison callback enforces caller budgets. */
export function maximalIntegerResourceIndices(
  vectors: readonly (readonly number[])[],
  groups?: readonly string[],
  compare?: () => void,
): number[] {
  if (
    groups &&
    (groups.length !== vectors.length || groups.some((group) => typeof group !== "string"))
  ) {
    throw new Error("Resource group dimensions must match the input");
  }
  const dimensions = vectors[0]?.length ?? 0;
  if (
    vectors.some(
      (vector) =>
        !dimensions || vector.length !== dimensions || !vector.every(Number.isSafeInteger),
    )
  ) {
    throw new Error(
      "Resource coordinates must be safe integers with consistent nonempty dimensions",
    );
  }
  // Lexicographic order puts every dominator before its descendants without
  // adding coordinates, which could overflow even for individually safe values.
  const ordered = vectors
    .map((_, index) => index)
    .sort((a, b) => {
      for (let axis = 0; axis < dimensions; axis++) {
        if (vectors[a][axis] !== vectors[b][axis])
          return vectors[a][axis] > vectors[b][axis] ? -1 : 1;
      }
      return a - b;
    });
  const frontiers = new Map<string, number[]>();
  const selected: number[] = [];
  for (const index of ordered) {
    const group = groups?.[index] ?? "";
    const frontier = frontiers.get(group) ?? [];
    const dominated = frontier.some((other) => {
      compare?.();
      return vectors[other].every((value, axis) => value >= vectors[index][axis]);
    });
    if (dominated) continue;
    // A later vector cannot dominate an earlier one in this order. Previously
    // discarded vectors are unnecessary because dominance is transitive.
    frontier.push(index);
    frontiers.set(group, frontier);
    selected.push(index);
  }
  return selected.sort((a, b) => a - b);
}
