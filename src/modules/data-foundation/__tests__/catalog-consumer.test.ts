import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { hashCardDatabase } from "@/lib/card-dataset-location";
import { cardDatasetVersion } from "@/lib/scryfall-card-data";
import { ingestDeckSource } from "@/lib/workflow/nodes/i01-deck-ingest";
import { createLocalCardRepository, resolveDeckDraft } from "@/lib/workflow/nodes/i02-card-resolve";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import type { CommanderPolicy } from "@/lib/workflow/contracts";
import { extractCardFactsV2 } from "@/modules/data-foundation/card-facts-v2";
import { validateCommanderDeckWithEvidenceV2 } from "@/modules/deck-analysis/01-basic-analysis/construction-v2";
import { generalCapabilityConsumer } from "@/modules/deck-analysis/01-basic-analysis/foundation-nodes";
import { SemanticLibraryCatalog } from "../semantics/semantic-catalog";
import {
  CatalogVerifiedPackagePool,
  readCatalogSelectionForConsumer,
} from "../semantics/catalog-consumer";

const REPO_ROOT = fs.realpathSync(process.cwd());
const CATALOG_PATH = path.join(
  REPO_ROOT,
  ".runtime/analysis-v2/semantic-library/catalog-v1.sqlite",
);
const GUARDED_POLICY_SHA = "20fbdf98b160d7dc79f5b125b0f14066899b407dcb618e72ab6e0f1b30283a0e";
const COMMANDER_POLICY: CommanderPolicy = {
  version: "commander-v2-dev@1",
  format: "commander",
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  effectiveThrough: null,
  deckSize: 100,
  maximumCommanders: 2,
  bannedOracleIds: [],
};

describe("readCatalogSelectionForConsumer", () => {
  const hasLocalCatalog =
    fs.existsSync(CATALOG_PATH) &&
    fs.existsSync(
      path.join(REPO_ROOT, "commander-test-decks-100/first-batch-hard-10/inputs/CS078/deck.txt"),
    );

  it.skipIf(!hasLocalCatalog)(
    "strictly reads multi-package selection including @18/@19 profiles (CS078) and fails closed on tampered selectionHash",
    () => {
      const pointer = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, "data/cards-active.json"), "utf8"),
      ) as {
        relativePath: string;
        sha256: string;
        dataVersion: string;
      };
      const dbRelPath = `data/${pointer.relativePath}`;
      const dbAbsPath = path.join(REPO_ROOT, dbRelPath);
      expect(hashCardDatabase(dbAbsPath)).toBe(pointer.sha256);

      const db = new Database(dbAbsPath, { readonly: true, fileMustExist: true });
      const catalog = new SemanticLibraryCatalog(CATALOG_PATH);
      try {
        const version = cardDatasetVersion(db);
        const cardRepo = createLocalCardRepository(version, db);
        const deckTxt = fs.readFileSync(
          path.join(
            REPO_ROOT,
            "commander-test-decks-100/first-batch-hard-10/inputs/CS078/deck.txt",
          ),
          "utf8",
        );
        const ingested = ingestDeckSource({
          kind: "text",
          name: "CS078",
          text: deckTxt,
          reference: "commander-test-decks-100/first-batch-hard-10/inputs/CS078/deck.txt",
        });
        const draft = resolveDeckDraft(ingested, version, cardRepo);
        const { validation } = validateCommanderDeckWithEvidenceV2(
          draft,
          COMMANDER_POLICY,
          "2026-12-01T10:00:00.000Z",
          { cardDataVersion: version },
        );
        const snapshot = buildResolvedDeckSnapshot({
          draft,
          validation,
          dataVersions: { cardData: version, commanderPolicy: COMMANDER_POLICY.version },
          createdAt: "2026-12-01T10:00:00.000Z",
        });
        const cardFacts = extractCardFactsV2(snapshot, "1.3.0");
        const intrinsicFacts = collectIntrinsicFacts(cardFacts);

        const selection = catalog.selectForDeck({
          deckId: "CS078",
          policySha: GUARDED_POLICY_SHA,
          cardDataset: { relativePath: dbRelPath, sha256: pointer.sha256, dataVersion: version },
          facts: intrinsicFacts,
        });
        expect(selection.summary.completeForConsumption).toBe(true);
        expect(selection.summary.selected).toBe(80);

        const consumed = readCatalogSelectionForConsumer({
          selection,
          facts: intrinsicFacts,
          consumer: generalCapabilityConsumer,
        });

        expect(consumed.intrinsicCapabilities.schemaVersion).toBe("IntrinsicCapabilitySet@1");
        expect(consumed.intrinsicCapabilities.cards).toHaveLength(80);
        expect(consumed.intrinsicCapabilities.semanticSnapshotId).toBe(selection.selectionHash);
        expect(consumed.consumptionProof.packageCount).toBeGreaterThan(1);
        expect(
          consumed.intrinsicCapabilities.cards.some(
            (c) => c.profileSchemaVersion === "RuleAlignedIntrinsicProfile@21",
          ),
        ).toBe(true);
        for (const card of consumed.intrinsicCapabilities.cards) {
          expect(consumed.semanticDependenciesBySource[card.sourceId]).toBeDefined();
        }

        // Pooled read produces identical receiptHash and hits verified pool on second read.
        const pool = new CatalogVerifiedPackagePool();
        try {
          const firstPooled = readCatalogSelectionForConsumer({
            selection,
            facts: intrinsicFacts,
            consumer: generalCapabilityConsumer,
            packagePool: pool,
          });
          const secondPooled = readCatalogSelectionForConsumer({
            selection,
            facts: intrinsicFacts,
            consumer: generalCapabilityConsumer,
            packagePool: pool,
          });
          expect(firstPooled.consumptionProof.receiptHash).toBe(
            consumed.consumptionProof.receiptHash,
          );
          expect(secondPooled.consumptionProof.receiptHash).toBe(
            consumed.consumptionProof.receiptHash,
          );
          expect(pool.stats().misses).toBe(consumed.consumptionProof.packageCount);
          expect(pool.stats().hits).toBe(consumed.consumptionProof.packageCount);
        } finally {
          pool.closeAll();
        }

        // Fail-closed check: tampered selectionHash must throw.
        expect(() =>
          readCatalogSelectionForConsumer({
            selection: { ...selection, selectionHash: "0".repeat(64) },
            facts: intrinsicFacts,
            consumer: generalCapabilityConsumer,
          }),
        ).toThrow(/hash mismatch/i);
      } finally {
        catalog.close();
        db.close();
      }
    },
  );
});
