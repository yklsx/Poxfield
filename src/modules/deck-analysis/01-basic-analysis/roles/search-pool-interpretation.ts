/** Only descriptions entailed by the bound selector, or non-predicate search
 * cardinality notes, may leave its candidate set exact. Original text is kept. */
export function isNonrestrictingSearchQualifier(
  qualifier: string | null,
  selector: unknown,
): boolean {
  if (!qualifier) return true;
  const description = qualifier
    .trim()
    .replace(
      /\s+\((?:mandatory|required) if (?:the )?library is (?:nonempty|not empty)(?: per CR 701\.23[a-z])?\)$/i,
      "",
    );
  const match =
    /^(?:up to )?(?:a|an|one|the|that|chosen) (?:(artifact|creature|enchantment|land|planeswalker|instant|sorcery|battle) )?card(?: (?:in your library|found while searching your library|found by this search))?\.?$/i.exec(
      description,
    );
  if (!match) return false;
  if (!match[1]) return true;
  const tree = selector as {
    anyOf?: Array<{ allOf?: Array<{ kind?: string; operator?: string; value?: string }> }>;
  } | null;
  return Boolean(
    tree &&
    Array.isArray(tree.anyOf) &&
    tree.anyOf.length &&
    tree.anyOf.every(
      (branch) =>
        Array.isArray(branch.allOf) &&
        branch.allOf.some(
          (predicate) =>
            predicate.kind === "card-type" &&
            predicate.operator === "is" &&
            predicate.value?.toLowerCase() === match[1].toLowerCase(),
        ),
    ),
  );
}
