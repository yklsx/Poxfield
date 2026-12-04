import {
  NodeExecutionError,
  type AnalysisIssue,
  type CommanderPolicy,
  type DeckValidationResult,
  type NodeManifest,
  type ResolvedDeckCard,
  type ResolvedDeckDraft,
} from "@/lib/workflow/contracts";

export const I03_DECK_VALIDATE_MANIFEST: NodeManifest = {
  nodeId: "I-03",
  version: "1.1.0",
  kind: "deterministic",
  responsibility: "Validate Commander deck construction against a versioned policy.",
  inputSchema: "ResolvedDeckDraft@1 + CommanderPolicy@1",
  outputSchema: "DeckValidationResult@1",
  dependencies: ["I-02"],
  cachePolicy: "resolved-draft-hash + policy-version + node-version",
  timeoutMs: 1_000,
  failurePolicy: "abort-workflow",
  owner: "workflow",
};

function fail(code: string, message: string, policyVersion?: string): never {
  throw new NodeExecutionError({
    nodeId: "I-03",
    code,
    severity: "error",
    message,
    policyVersion,
  });
}

function validatePolicy(policy: CommanderPolicy, evaluatedAt: string): void {
  if (!policy.version || policy.format !== "commander" || !Number.isInteger(policy.deckSize)) {
    fail("POLICY_INVALID", "Commander policy is missing required versioned fields.", policy.version);
  }
  const evaluated = Date.parse(evaluatedAt);
  const from = Date.parse(policy.effectiveFrom);
  const through = policy.effectiveThrough === null ? null : Date.parse(policy.effectiveThrough);
  if (!Number.isFinite(evaluated) || !Number.isFinite(from) || (through !== null && !Number.isFinite(through))) {
    fail("POLICY_INVALID", "Commander policy contains an invalid effective date.", policy.version);
  }
  if (evaluated < from || (through !== null && evaluated > through)) {
    fail("POLICY_NOT_EFFECTIVE", "Commander policy is not effective at the evaluation time.", policy.version);
  }
}

function issue(
  policy: CommanderPolicy,
  code: string,
  message: string,
  card?: ResolvedDeckCard,
  path?: string,
  details?: Record<string, unknown>
): AnalysisIssue {
  return {
    nodeId: "I-03",
    code,
    severity: "error",
    message,
    policyVersion: policy.version,
    ...(card ? { cardOracleId: card.oracleId } : {}),
    ...(path ? { path } : {}),
    ...(details ? { details } : {}),
  };
}

function canBeCommander(card: ResolvedDeckCard): boolean {
  if (/\bLegendary\b.*\bCreature\b/i.test(card.typeLine)) return true;
  return /can be your commander/i.test(card.oracleText ?? "");
}

function isBackground(card: ResolvedDeckCard): boolean {
  return /\bLegendary\b.*\bEnchantment\b.*\bBackground\b/i.test(card.typeLine);
}

function hasKeyword(card: ResolvedDeckCard, keyword: string): boolean {
  return card.keywords.some((value) => value.toLowerCase() === keyword.toLowerCase());
}

function partnerWithName(card: ResolvedDeckCard): string | null {
  const match = card.oracleText?.match(/Partner with ([^\n(]+)/i);
  return match?.[1]?.trim() ?? null;
}

function isValidCommanderPair(first: ResolvedDeckCard, second: ResolvedDeckCard): boolean {
  if (hasKeyword(first, "Partner") && hasKeyword(second, "Partner")) return true;
  if (hasKeyword(first, "Friends forever") && hasKeyword(second, "Friends forever")) return true;

  const firstPartner = partnerWithName(first);
  const secondPartner = partnerWithName(second);
  if (firstPartner?.toLowerCase() === second.name.toLowerCase()) return true;
  if (secondPartner?.toLowerCase() === first.name.toLowerCase()) return true;

  const firstIsBackground = /\bBackground\b/i.test(first.typeLine);
  const secondIsBackground = /\bBackground\b/i.test(second.typeLine);
  const firstChoosesBackground = hasKeyword(first, "Choose a Background") || /Choose a Background/i.test(first.oracleText ?? "");
  const secondChoosesBackground = hasKeyword(second, "Choose a Background") || /Choose a Background/i.test(second.oracleText ?? "");
  if ((firstIsBackground && secondChoosesBackground) || (secondIsBackground && firstChoosesBackground)) return true;

  const firstCompanion = hasKeyword(first, "Doctor's companion");
  const secondCompanion = hasKeyword(second, "Doctor's companion");
  const firstDoctor = /\bTime Lord Doctor\b/i.test(first.typeLine);
  const secondDoctor = /\bTime Lord Doctor\b/i.test(second.typeLine);
  return (firstCompanion && secondDoctor) || (secondCompanion && firstDoctor);
}

function allowsMultipleCopies(card: ResolvedDeckCard): boolean {
  if (/\bBasic\b/i.test(card.typeLine)) return true;
  return /A deck can have any number of cards named/i.test(card.oracleText ?? "");
}

export function validateCommanderDeck(
  draft: ResolvedDeckDraft,
  policy: CommanderPolicy,
  evaluatedAt: string
): DeckValidationResult {
  validatePolicy(policy, evaluatedAt);
  if (draft.unresolvedCardNames.length > 0 || draft.ambiguousCardNames.length > 0) {
    fail("UNRESOLVED_CARDS", "Every card must resolve uniquely before validation.", policy.version);
  }

  const errors: AnalysisIssue[] = [];
  const allCards = [...draft.commanders, ...draft.mainboard];
  const total = allCards.reduce((sum, card) => sum + card.quantity, 0);
  if (total !== policy.deckSize) {
    errors.push(issue(
      policy,
      "DECK_SIZE_MISMATCH",
      `Commander deck contains ${total} cards; policy requires ${policy.deckSize}.`,
      undefined,
      "deck",
      { actual: total, expected: policy.deckSize }
    ));
  }

  if (draft.commanders.length === 0 || draft.commanders.length > policy.maximumCommanders) {
    errors.push(issue(
      policy,
      "COMMANDER_COUNT_INVALID",
      `Commander count must be between 1 and ${policy.maximumCommanders}.`,
      undefined,
      "commanders",
      { actual: draft.commanders.length }
    ));
  }
  const validPair = draft.commanders.length === 2
    && isValidCommanderPair(draft.commanders[0], draft.commanders[1]);
  draft.commanders.forEach((card, index) => {
    if (card.quantity !== 1) {
      errors.push(issue(
        policy,
        "COMMANDER_QUANTITY_INVALID",
        `${card.name} must appear exactly once in the command zone.`,
        card,
        `commanders[${index}]`,
        { actual: card.quantity, expected: 1 }
      ));
    }
    const pairedBackground = validPair && isBackground(card);
    if (!canBeCommander(card) && !pairedBackground) {
      errors.push(issue(
        policy,
        "COMMANDER_NOT_ELIGIBLE",
        `${card.name} does not have an explicit commander qualification.`,
        card,
        `commanders[${index}]`
      ));
    }
  });
  if (draft.commanders.length === 2 && !validPair) {
    errors.push(issue(
      policy,
      "INVALID_COMMANDER_PAIR",
      "The two commanders do not declare a compatible pairing rule.",
      undefined,
      "commanders"
    ));
  }

  const byOracleId = new Map<string, { card: ResolvedDeckCard; quantity: number; path: string }>();
  allCards.forEach((card, index) => {
    const path = index < draft.commanders.length
      ? `commanders[${index}]`
      : `mainboard[${index - draft.commanders.length}]`;
    const existing = byOracleId.get(card.oracleId);
    if (existing) existing.quantity += card.quantity;
    else byOracleId.set(card.oracleId, { card, quantity: card.quantity, path });
  });
  for (const { card, quantity, path } of byOracleId.values()) {
    if (quantity > 1 && !allowsMultipleCopies(card)) {
      errors.push(issue(
        policy,
        "SINGLETON_VIOLATION",
        `${card.name} appears ${quantity} times without a singleton exception.`,
        card,
        path,
        { quantity }
      ));
    }
  }

  const bannedIds = new Set(policy.bannedOracleIds);
  allCards.forEach((card, index) => {
    if (!bannedIds.has(card.oracleId)) return;
    const path = index < draft.commanders.length
      ? `commanders[${index}]`
      : `mainboard[${index - draft.commanders.length}]`;
    errors.push(issue(policy, "BANNED_CARD", `${card.name} is banned by the active policy.`, card, path));
  });

  const commanderIdentity = new Set(draft.commanders.flatMap((card) => card.colorIdentity));
  allCards.forEach((card, index) => {
    const outside = card.colorIdentity.filter((color) => !commanderIdentity.has(color));
    if (outside.length === 0) return;
    const path = index < draft.commanders.length
      ? `commanders[${index}]`
      : `mainboard[${index - draft.commanders.length}]`;
    errors.push(issue(
      policy,
      "COLOR_IDENTITY_VIOLATION",
      `${card.name} contains colors outside the commander's color identity.`,
      card,
      path,
      { outsideColors: outside }
    ));
  });

  return {
    validForAnalysis: errors.length === 0,
    errors,
    warnings: [],
    policyVersion: policy.version,
  };
}
