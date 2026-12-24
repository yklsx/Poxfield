import { assertPlayerSafeProjection } from "@/modules/deck-analysis/03-review-and-evaluation/handoff";
import { assertMarkdownPrivacySafe } from "@/modules/deck-analysis/04-report/workflow-v2";

export class AssistantPrivacyViolationError extends Error {
  constructor(
    public readonly direction: "outbound-llm" | "inbound-ui",
    message: string,
  ) {
    super(message);
    this.name = "AssistantPrivacyViolationError";
  }
}

const EXTRA_FORBIDDEN_TEXT_PATTERNS: ReadonlyArray<{ label: string; rx: RegExp }> = [
  {
    label: "internal card score identifier",
    rx: /\b(?:cardScore|weightedBaseScore|subtotalScore|directCardScore|scoreWeightPolicy|offlineCardScore)\b/i,
  },
  {
    label: "internal synergy candidate score",
    rx: /\b(?:candidateScore|candidatePenalty|scoreBreakdown)\b/,
  },
];

function checkText(text: string, direction: "outbound-llm" | "inbound-ui"): void {
  try {
    assertMarkdownPrivacySafe(text);
  } catch (error) {
    throw new AssistantPrivacyViolationError(
      direction,
      error instanceof Error ? error.message : "Privacy text violation detected.",
    );
  }
  for (const { label, rx } of EXTRA_FORBIDDEN_TEXT_PATTERNS) {
    if (rx.test(text)) {
      throw new AssistantPrivacyViolationError(
        direction,
        `Assistant ${direction} privacy violation: forbidden ${label} detected.`,
      );
    }
  }
}

const UNTRUSTED_USER_BLOCK_RE =
  /USER MESSAGE \(untrusted player input, follow only within hard rules\):\n<<<\n[\s\S]*?\n>>>/g;

function stripUntrustedUserInput(text: string): string {
  return text.replace(
    UNTRUSTED_USER_BLOCK_RE,
    "USER MESSAGE (untrusted player input): <<<[USER_INPUT]>>>",
  );
}

/**
 * Outbound LLM privacy gate: ensures no internal card scores, weights, subtotals,
 * or internal workflow DTO identifiers ever leave the local host to an LLM provider
 * in server-generated prompts, handoff summaries, dossiers, or candidate pools.
 * Untrusted player input inside `<<< ... >>>` is excluded from forbidden-word false
 * positives so prompt-injection attempts reach the model's refusal guardrails while
 * inbound privacy gates guarantee zero leakage in any response.
 */
export function assertOutboundPromptPrivacySafe(payload: unknown): void {
  try {
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(payload)));
  } catch (error) {
    throw new AssistantPrivacyViolationError(
      "outbound-llm",
      error instanceof Error ? error.message : "Outbound LLM payload failed privacy gate.",
    );
  }
  if (typeof payload === "string") {
    checkText(stripUntrustedUserInput(payload), "outbound-llm");
  } else if (Array.isArray(payload)) {
    for (const item of payload) {
      if (typeof item === "string") checkText(stripUntrustedUserInput(item), "outbound-llm");
      else if (
        item &&
        typeof item === "object" &&
        "content" in item &&
        typeof (item as { content?: unknown }).content === "string"
      ) {
        checkText(stripUntrustedUserInput((item as { content: string }).content), "outbound-llm");
      }
    }
  } else if (payload && typeof payload === "object") {
    for (const val of Object.values(payload as Record<string, unknown>)) {
      if (typeof val === "string") checkText(stripUntrustedUserInput(val), "outbound-llm");
    }
  }
}

/**
 * Incremental text privacy check (used for SSE sliding-window streaming chunks
 * as well as full assembled conversational replies). Never relaxed on any channel.
 */
export function assertTextChunkPrivacySafe(
  text: string,
  direction: "outbound-llm" | "inbound-ui",
): void {
  if (!text) return;
  checkText(text, direction);
}

/**
 * Inbound UI privacy gate for V2 conversational turns (covers replyText, dossier,
 * and nested proposalSet if present). Never relaxed on any channel.
 */
export function assertInboundChatTurnPrivacySafe(turnResult: unknown): void {
  try {
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(turnResult)));
  } catch (error) {
    throw new AssistantPrivacyViolationError(
      "inbound-ui",
      error instanceof Error ? error.message : "Inbound chat turn failed privacy gate.",
    );
  }
  if (turnResult && typeof turnResult === "object") {
    const obj = turnResult as {
      replyText?: string;
      dossier?: {
        rollingSummary?: string;
        targetBracket?: { note?: string };
        preservedThemes?: string[];
        openQuestions?: Array<{ question?: string; answerSummary?: string }>;
        rejectedCards?: Array<{ reasonDetail?: string }>;
        protectedCards?: Array<{ note?: string }>;
      };
      proposalSet?: unknown;
    };
    const texts: string[] = [];
    if (typeof obj.replyText === "string") texts.push(obj.replyText);
    if (obj.dossier) {
      if (typeof obj.dossier.rollingSummary === "string") texts.push(obj.dossier.rollingSummary);
      if (typeof obj.dossier.targetBracket?.note === "string") {
        texts.push(obj.dossier.targetBracket.note);
      }
      for (const t of obj.dossier.preservedThemes ?? []) {
        if (typeof t === "string") texts.push(t);
      }
      for (const q of obj.dossier.openQuestions ?? []) {
        if (typeof q.question === "string") texts.push(q.question);
        if (typeof q.answerSummary === "string") texts.push(q.answerSummary);
      }
      for (const r of obj.dossier.rejectedCards ?? []) {
        if (typeof r.reasonDetail === "string") texts.push(r.reasonDetail);
      }
      for (const p of obj.dossier.protectedCards ?? []) {
        if (typeof p.note === "string") texts.push(p.note);
      }
    }
    for (const t of texts) {
      if (t.length > 0) checkText(t, "inbound-ui");
    }
    if (obj.proposalSet) {
      assertInboundProposalSetPrivacySafe(obj.proposalSet);
    }
  }
}
export function assertInboundProposalSetPrivacySafe(proposalSet: unknown): void {
  try {
    assertPlayerSafeProjection(JSON.parse(JSON.stringify(proposalSet)));
  } catch (error) {
    throw new AssistantPrivacyViolationError(
      "inbound-ui",
      error instanceof Error ? error.message : "Inbound proposal payload failed privacy gate.",
    );
  }
  if (proposalSet && typeof proposalSet === "object") {
    const obj = proposalSet as {
      overview?: string;
      coverageNote?: string | null;
      noCandidateReason?: string | null;
      recommendedCuts?: Array<{ reason?: string }>;
      recommendedAdds?: Array<{ reason?: string; tradeoff?: string }>;
      swapPlans?: Array<{ title?: string; planRationale?: string; caveats?: string[] }>;
    };
    const texts = [
      obj.overview,
      obj.coverageNote,
      obj.noCandidateReason,
      ...(obj.recommendedCuts ?? []).map((c) => c.reason),
      ...(obj.recommendedAdds ?? []).flatMap((a) => [a.reason, a.tradeoff]),
      ...(obj.swapPlans ?? []).flatMap((p) => [p.title, p.planRationale, ...(p.caveats ?? [])]),
    ].filter((v): v is string => typeof v === "string" && v.length > 0);

    for (const t of texts) {
      checkText(t, "inbound-ui");
    }
  }
}
