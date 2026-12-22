import { describe, expect, it } from "vitest";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { verifyReviewedAnalysisContext } from "../audit/review-context";
import { createReviewedContextFixture as input } from "./review-context-fixtures";
import { buildValidReviewPackage } from "./test-fixtures";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
describe("same-input review and final-ledger closure", () => {
  it("uses the canonical snapshot builder for the new synthetic context", () => {
    const request = input(),
      snapshot = request.basic.snapshot;
    const rebuilt = buildResolvedDeckSnapshot({
      draft: {
        name: snapshot.name,
        commanders: snapshot.commanders,
        mainboard: snapshot.mainboard,
        source: snapshot.source,
        unresolvedCardNames: [],
        ambiguousCardNames: [],
      },
      validation: request.basic.validation,
      dataVersions: {
        ...snapshot.dataVersions,
        cardData: snapshot.cardDataVersion,
        commanderPolicy: request.basic.validation.policyVersion,
      },
      createdAt: snapshot.createdAt,
    });
    expect(snapshot).toEqual(rebuilt);
  });
  it("binds the current handoffs, complete audit and deterministic ledger in one receipt", () => {
    const request = input(),
      receipt = verifyReviewedAnalysisContext(request);
    expect(receipt).toMatchObject({
      schemaVersion: "ReviewedAnalysisContext@1",
      visibility: "internal",
      basicHandoffHash: hash(request.basic),
      advancedHandoffHash: hash(request.advanced),
      auditHash: request.reviewResult.auditHash,
      catalogHash: request.reviewResult.catalogHash,
      ledgerContentHash: hash(request.finalLedger),
      ledgerBodyHash: request.finalLedger.ledgerHash,
      reviewExecutionKind: "offline-fixture",
      productionPublished: false,
    });
    const { reviewedContextHash, ...body } = receipt;
    expect(reviewedContextHash).toBe(hash(body));
  });
  it("rejects a stale advanced parent binding", () => {
    const request = input();
    request.advanced.basicHandoffHash = hash("different-basic");
    expect(() => verifyReviewedAnalysisContext(request)).toThrow(/handoff|context|binding/i);
  });
  it("rejects a foreign audit even after the advanced header is rebound to the new basic", () => {
    const request = input();
    request.basic.snapshot.name += " changed";
    request.advanced.basicHandoffHash = hash(request.basic);
    expect(() => verifyReviewedAnalysisContext(request)).toThrow(/packet|catalog|context|hash/i);
  });
  it("rejects stale snapshot identity even if all audit and ledger headers are newly bound", () => {
    const request = input();
    request.basic.snapshot.name += " changed";
    request.advanced.basicHandoffHash = hash(request.basic);
    request.reviewResult = validateOnlineReviewV2(
      request.basic,
      request.advanced,
      buildValidReviewPackage(request.basic, request.advanced),
    );
    request.finalLedger = buildFinalLedgerV2(request.advanced, request.reviewResult);
    expect(() => verifyReviewedAnalysisContext(request)).toThrow(/snapshot/i);
  });
  it("rejects changed audit conclusions without trusting the stored audit hash", () => {
    const request = input();
    request.reviewResult.decisions[0].rationale += " changed";
    expect(() => verifyReviewedAnalysisContext(request)).toThrow(/audit|review|context|hash/i);
  });
  it("checks the derived audit summary as well as its hashed decision body", () => {
    const request = input();
    request.reviewResult.summary.accepted++;
    expect(() => verifyReviewedAnalysisContext(request)).toThrow(/audit|review|context|hash/i);
  });
  it("rejects a rehashed ledger whose final plan was not produced by this audit", () => {
    const request = input();
    request.finalLedger.finalPlan.paths[0].description += " changed";
    const { ledgerHash: _old, ...body } = request.finalLedger;
    request.finalLedger.ledgerHash = hash(body);
    expect(() => verifyReviewedAnalysisContext(request)).toThrow(/ledger|context|hash/i);
  });
  it("rejects missing decisions and a historical basic contract", () => {
    const missing = input();
    missing.reviewResult.decisions.pop();
    expect(() => verifyReviewedAnalysisContext(missing)).toThrow(/omitted|review|catalog|context/i);
    const legacy = input();
    expect(() =>
      verifyReviewedAnalysisContext({
        ...legacy,
        basic: { ...legacy.basic, schemaVersion: "BasicAnalysisHandoff@8" },
      }),
    ).toThrow();
  });
  it("preserves the producer's canonical treatment of empty optional arrays", () => {
    const request = input(),
      packageInput = buildValidReviewPackage(request.basic, request.advanced);
    packageInput.response.phaseRevisions = [];
    packageInput.response.supplementalPaths = [];
    packageInput.response.actionableWatchouts = [];
    request.reviewResult = validateOnlineReviewV2(request.basic, request.advanced, packageInput);
    request.finalLedger = buildFinalLedgerV2(request.advanced, request.reviewResult);
    expect(verifyReviewedAnalysisContext(request).reviewedContextHash).toBe(
      verifyReviewedAnalysisContext(input()).reviewedContextHash,
    );
  });
  it("rejects a fixture relabeled as published even when its body hashes agree", () => {
    const request = input(),
      packageInput = buildValidReviewPackage(request.basic, request.advanced);
    packageInput.provenance.productionPublished = true;
    request.reviewResult = validateOnlineReviewV2(request.basic, request.advanced, packageInput);
    request.finalLedger = buildFinalLedgerV2(request.advanced, request.reviewResult);
    expect(() => verifyReviewedAnalysisContext(request)).toThrow(/fixture|publication|published/i);
  });
});
