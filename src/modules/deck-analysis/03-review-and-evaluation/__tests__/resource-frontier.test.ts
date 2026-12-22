import { describe, expect, it } from "vitest";
import { maximalIntegerResourceIndices } from "../kernel/resource-frontier";

function exhaustive(vectors: number[][], groups = vectors.map(() => "")) {
  return vectors.flatMap((vector, index) =>
    vectors.some(
      (other, j) =>
        index !== j &&
        groups[index] === groups[j] &&
        other.every((value, axis) => value >= vector[axis]) &&
        (other.some((value, axis) => value > vector[axis]) || j < index),
    )
      ? []
      : [index],
  );
}
describe("exact grouped integer-resource frontier", () => {
  it("agrees with exhaustive dominance for every subset of a finite resource square", () => {
    const square = Array.from({ length: 9 }, (_, index) => [Math.floor(index / 3), index % 3]);
    for (let mask = 0; mask < 512; mask++) {
      const vectors = square.filter((_, index) => mask & (1 << index));
      for (const groups of [
        vectors.map(() => "same"),
        vectors.map((_, index) => String(index % 2)),
      ]) {
        expect(maximalIntegerResourceIndices(vectors, groups)).toEqual(exhaustive(vectors, groups));
      }
    }
  });
  it("preserves resource tradeoffs, duplicate ties and input order", () => {
    const cube = Array.from({ length: 27 }, (_, index) => [
      Math.floor(index / 9),
      Math.floor(index / 3) % 3,
      index % 3,
    ]);
    for (const a of cube)
      for (const b of cube)
        for (const c of cube) {
          const vectors = [a, b, c];
          expect(maximalIntegerResourceIndices(vectors)).toEqual(exhaustive(vectors));
        }
    expect(
      maximalIntegerResourceIndices([
        [Number.MAX_SAFE_INTEGER, 1],
        [Number.MAX_SAFE_INTEGER - 1, 2],
      ]),
    ).toEqual([0, 1]);
  });
  it("avoids comparing every pair when one frame dominates a long chain", () => {
    const vectors = Array.from({ length: 100 }, (_, index) => [index, index]);
    let comparisons = 0;
    expect(
      maximalIntegerResourceIndices(vectors, undefined, () => {
        comparisons++;
      }),
    ).toEqual([99]);
    expect(comparisons).toBe(99);
    expect(vectors[0]).toEqual([0, 0]);
  });
  it("fails explicitly for inconsistent coordinates and propagates comparison budgets", () => {
    for (const vectors of [
      [[0], [1, 2]],
      [[NaN]],
      [[]],
      [[0.5]],
      [[Number.MAX_SAFE_INTEGER + 1]],
    ]) {
      expect(() => maximalIntegerResourceIndices(vectors)).toThrow(/integer|dimension/i);
    }
    expect(() => maximalIntegerResourceIndices([[0]], [])).toThrow(/group/i);
    expect(() =>
      maximalIntegerResourceIndices([[1], [0]], undefined, () => {
        throw Error("comparison budget");
      }),
    ).toThrow(/comparison budget/);
  });
});
