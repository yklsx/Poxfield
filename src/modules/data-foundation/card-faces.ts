import type { ResolvedCard } from "./card-contracts";

export function hasReversibleFaces(card?: ResolvedCard): boolean {
  return (
    (card?.faces?.length ?? 0) > 1 &&
    (["modal_dfc", "transform", "reversible_card", "double_faced_token"].includes(
      card?.layout ?? "",
    ) ||
      card!.faces!.every((face) => Boolean(face.image_normal || face.image_png)))
  );
}
/** A missing reverse-face image stays missing instead of inheriting the front image. */
export function cardAtFace(
  card: ResolvedCard | undefined,
  faceIndex: number,
): ResolvedCard | undefined {
  if (!card || !hasReversibleFaces(card)) return card;
  const face = card.faces?.[faceIndex] ?? card.faces![0];
  return { ...card, ...face };
}
