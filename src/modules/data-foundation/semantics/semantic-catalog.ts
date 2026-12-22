import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { z } from "zod";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import {
  intrinsicFactsSchema,
  type IntrinsicFacts,
} from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import { hashTerraBytes } from "./terra-agent-artifacts";
import { openPreparedSemanticRepository } from "./prepared-snapshot-v3";
import {
  SEMANTIC_LINT_CODES,
  SEMANTIC_LINT_VERSION,
  extractProfileTags,
  lintIntrinsicProfile,
  semanticLintFindingSchema,
  type SemanticLintCode,
  type SemanticLintFinding,
} from "./semantic-lint";

const text = z.string().min(1);
const sha = z.string().regex(/^[a-f0-9]{64}$/);

export const SEMANTIC_CATALOG_SCHEMA_VERSION = "SemanticCatalog@1" as const;

export const packageFormatSchema = z.enum([
  "PreparedSemanticSnapshot@2",
  "PreparedSemanticSnapshot@3",
]);
export type PackageFormat = z.infer<typeof packageFormatSchema>;

export const quarantinedRecordRuleSchema = z
  .object({
    oracleId: text,
    profileHash: sha.optional(),
    semanticKey: sha.optional(),
    manifestSha: sha.optional(),
    reason: text,
    ruleBasis: text,
    evidenceRef: text,
  })
  .strict();

export const conflictResolutionRuleSchema = z
  .object({
    oracleId: text,
    factsHash: sha,
    chosenProfileHash: sha,
    reason: text,
    evidenceRef: text,
  })
  .strict();

export const semanticReusePolicySchema = z
  .object({
    schemaVersion: z.literal("SemanticReusePolicy@1"),
    policyId: text,
    description: text,
    consumer: z
      .object({
        id: text,
        version: text,
        supportedProfileSchemas: z.array(text).min(1),
        supportedGrammarVersions: z.array(text).min(1),
      })
      .strict(),
    allowedFormats: z.array(packageFormatSchema).min(1),
    blockedLintCodes: z.array(z.enum(SEMANTIC_LINT_CODES)),
    quarantinedRecords: z.array(quarantinedRecordRuleSchema),
    conflictResolutions: z.array(conflictResolutionRuleSchema),
  })
  .strict();

export type SemanticReusePolicy = z.infer<typeof semanticReusePolicySchema>;

export type SelectionDisposition =
  | "selected"
  | "missing"
  | "facts_stale"
  | "ineligible"
  | "incompatible"
  | "quarantined"
  | "lint_blocked"
  | "conflict";

export type SelectedCardBinding = {
  oracleId: string;
  factsHash: string;
  manifestSha: string;
  manifestPath: string;
  workspaceRoot: string;
  format: PackageFormat;
  databaseSha: string;
  receiptSha: string;
  sourceId: string;
  semanticKey: string;
  profileHash: string;
  profileSchemaVersion: string;
  grammarVersion: string;
  generationNodeVersion: string;
  auditNodeVersion: string;
  equivalentCandidateCount: number;
  conflictResolutionApplied: boolean;
};

export type DeckSelectionEntry = {
  oracleId: string;
  name: string;
  factsHash: string;
  disposition: SelectionDisposition;
  selected: SelectedCardBinding | null;
  details: Record<string, unknown>;
};

export type FrozenCatalogSelection = {
  schemaVersion: "SemanticCatalogSelection@1";
  selectionHash: string;
  deckId: string;
  policySha: string;
  policyId: string;
  lintVersion: typeof SEMANTIC_LINT_VERSION;
  cardDataset: {
    relativePath: string;
    sha256: string;
    dataVersion: string;
  };
  createdAt: string;
  summary: {
    totalOracles: number;
    selected: number;
    missing: number;
    factsStale: number;
    ineligible: number;
    incompatible: number;
    quarantined: number;
    lintBlocked: number;
    conflict: number;
    reusableRatio: number;
    completeForConsumption: boolean;
  };
  entries: DeckSelectionEntry[];
};

export type PackageRegistrationResult = {
  status: "registered" | "already-registered";
  manifestSha: string;
  manifestPath: string;
  format: PackageFormat;
  snapshotId: string;
  recordCount: number;
  eligibleRecordCount: number;
  lintFindingCount: number;
  tagCount: number;
};

export type CatalogStats = {
  packages: number;
  cardRows: number;
  uniqueOracles: number;
  uniqueEligibleOracles: number;
  policies: number;
  tagRows: number;
  lintFindingRows: number;
  oraclesWithLintFindings: number;
  lintCountsByCode: Record<string, number>;
  topOperations: Array<{ operation: string; cardRows: number; uniqueOracles: number }>;
};

export type ImpactQueryResult = {
  totalUniqueOracles: number;
  matchedByTagCount: number;
  matchedByOracleTextCount: number;
  matchedByBothCount: number;
  affectedUniqueOracles: number;
  blastRadiusRatio: number;
  cards: Array<{
    oracleId: string;
    name: string | null;
    matchedByTag: boolean;
    matchedByOracleText: boolean;
    operations: string[];
    lintCodes: string[];
    manifestShas: string[];
  }>;
};

type CandidateRow = {
  manifest_sha: string;
  manifest_path: string;
  workspace_root: string;
  format: PackageFormat;
  database_sha: string;
  receipt_sha: string;
  oracle_id: string;
  source_id: string;
  facts_hash: string;
  dependencies_hash: string;
  semantic_key: string;
  profile_hash: string;
  profile_schema_version: string;
  grammar_version: string;
  generation_node_version: string;
  audit_node_version: string;
  eligible: number;
};

function compareSemverish(a: string, b: string): number {
  const numA = a.match(/\d+/g)?.map(Number) ?? [];
  const numB = b.match(/\d+/g)?.map(Number) ?? [];
  const len = Math.max(numA.length, numB.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (numA[i] ?? 0) - (numB[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

function compareCandidatesDeterministic(a: CandidateRow, b: CandidateRow): number {
  // Prefer newer snapshot format (@3 over @2), then newer grammar, then newer producer version,
  // then lexicographically stable manifest_sha + semantic_key.
  if (a.format !== b.format) return a.format > b.format ? -1 : 1;
  const grammarCmp = compareSemverish(b.grammar_version, a.grammar_version);
  if (grammarCmp !== 0) return grammarCmp;
  const genCmp = compareSemverish(b.generation_node_version, a.generation_node_version);
  if (genCmp !== 0) return genCmp;
  const auditCmp = compareSemverish(b.audit_node_version, a.audit_node_version);
  if (auditCmp !== 0) return auditCmp;
  if (a.manifest_sha !== b.manifest_sha) return a.manifest_sha.localeCompare(b.manifest_sha);
  return a.semantic_key.localeCompare(b.semantic_key);
}

function matchesQuarantineRule(
  candidate: CandidateRow,
  rule: z.infer<typeof quarantinedRecordRuleSchema>,
): boolean {
  if (candidate.oracle_id !== rule.oracleId) return false;
  if (rule.profileHash && candidate.profile_hash !== rule.profileHash) return false;
  if (rule.semanticKey && candidate.semantic_key !== rule.semanticKey) return false;
  if (rule.manifestSha && candidate.manifest_sha !== rule.manifestSha) return false;
  return true;
}

export class SemanticLibraryCatalog {
  readonly dbPath: string;
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS catalog_metadata (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS packages (
        manifest_sha TEXT PRIMARY KEY NOT NULL,
        manifest_path TEXT NOT NULL,
        workspace_root TEXT NOT NULL,
        format TEXT NOT NULL CHECK (format IN ('PreparedSemanticSnapshot@2', 'PreparedSemanticSnapshot@3')),
        snapshot_id TEXT NOT NULL,
        database_sha TEXT NOT NULL,
        receipt_sha TEXT NOT NULL,
        record_count INTEGER NOT NULL CHECK (record_count > 0),
        eligible_record_count INTEGER NOT NULL CHECK (eligible_record_count >= 0),
        verified_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cards (
        manifest_sha TEXT NOT NULL REFERENCES packages(manifest_sha) ON DELETE CASCADE,
        oracle_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        facts_hash TEXT NOT NULL,
        dependencies_hash TEXT NOT NULL,
        semantic_key TEXT NOT NULL,
        profile_hash TEXT NOT NULL,
        profile_schema_version TEXT NOT NULL,
        grammar_version TEXT NOT NULL,
        generation_node_version TEXT NOT NULL,
        audit_node_version TEXT NOT NULL,
        eligible INTEGER NOT NULL CHECK (eligible IN (0, 1)),
        PRIMARY KEY (manifest_sha, oracle_id),
        UNIQUE (manifest_sha, semantic_key)
      );

      CREATE INDEX IF NOT EXISTS cards_lookup
        ON cards(oracle_id, facts_hash, eligible, dependencies_hash);

      CREATE TABLE IF NOT EXISTS card_tags (
        manifest_sha TEXT NOT NULL,
        oracle_id TEXT NOT NULL,
        tag_kind TEXT NOT NULL CHECK (tag_kind IN ('operation', 'rule_number', 'ability_kind', 'lint_code')),
        tag_value TEXT NOT NULL,
        PRIMARY KEY (manifest_sha, oracle_id, tag_kind, tag_value),
        FOREIGN KEY (manifest_sha, oracle_id) REFERENCES cards(manifest_sha, oracle_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS card_tags_lookup
        ON card_tags(tag_kind, tag_value, oracle_id);

      CREATE TABLE IF NOT EXISTS card_lint_findings (
        manifest_sha TEXT NOT NULL,
        oracle_id TEXT NOT NULL,
        finding_index INTEGER NOT NULL CHECK (finding_index >= 0),
        code TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('error', 'warning')),
        pointer TEXT NOT NULL,
        rule_basis TEXT NOT NULL,
        finding_json TEXT NOT NULL,
        PRIMARY KEY (manifest_sha, oracle_id, finding_index),
        FOREIGN KEY (manifest_sha, oracle_id) REFERENCES cards(manifest_sha, oracle_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS card_lint_lookup
        ON card_lint_findings(code, oracle_id);

      CREATE TABLE IF NOT EXISTS policies (
        policy_sha TEXT PRIMARY KEY NOT NULL,
        policy_id TEXT NOT NULL,
        policy_json TEXT NOT NULL,
        registered_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS preparation_log (
        log_id INTEGER PRIMARY KEY AUTOINCREMENT,
        stage TEXT NOT NULL CHECK (stage IN ('S-20', 'A-30', 'register', 'policy', 'review')),
        subject_key TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('queued', 'succeeded', 'failed', 'quarantined')),
        evidence_ref TEXT NOT NULL,
        notes TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      );
    `);

    const existingSchema = this.db
      .prepare("SELECT value FROM catalog_metadata WHERE key = 'schema_version'")
      .get() as { value: string } | undefined;
    if (!existingSchema) {
      this.db
        .prepare(
          "INSERT INTO catalog_metadata (key, value) VALUES ('schema_version', ?), ('lint_version', ?)",
        )
        .run(SEMANTIC_CATALOG_SCHEMA_VERSION, SEMANTIC_LINT_VERSION);
    } else if (existingSchema.value !== SEMANTIC_CATALOG_SCHEMA_VERSION) {
      throw new Error(
        `Incompatible semantic catalog schema: expected ${SEMANTIC_CATALOG_SCHEMA_VERSION}, got ${existingSchema.value}`,
      );
    }
  }

  /**
   * Strictly opens, hash-verifies, lints, and idempotently registers an immutable
   * PreparedSemanticSnapshot@2 or @3 package into the shared catalog.
   */
  registerPackage(options: {
    workspaceRoot: string;
    manifestPath: string;
    expectedManifestSha?: string;
    verifyProvenance?: boolean;
    verifiedAt?: string;
  }): PackageRegistrationResult {
    const resolvedRoot = fs.realpathSync(options.workspaceRoot);
    const normalizedManifestPath = options.manifestPath.replace(/\\/g, "/");
    const absManifest = path.resolve(resolvedRoot, ...normalizedManifestPath.split("/"));
    if (!fs.existsSync(absManifest)) {
      throw new Error(`Manifest file does not exist: ${absManifest}`);
    }

    const manifestBytes = fs.readFileSync(absManifest, "utf8");
    const manifestSha = hashTerraBytes(manifestBytes);
    if (options.expectedManifestSha && options.expectedManifestSha !== manifestSha) {
      throw new Error(
        `Manifest SHA mismatch for ${normalizedManifestPath}: expected ${options.expectedManifestSha}, got ${manifestSha}`,
      );
    }

    const repo = openPreparedSemanticRepository({
      workspaceRoot: resolvedRoot,
      manifestPath: normalizedManifestPath,
      manifestSha256: manifestSha,
      consumptionMode: "development-fixture",
    });

    try {
      if (options.verifyProvenance) {
        repo.verifyArchivedProvenance();
      }

      const format = packageFormatSchema.parse(repo.manifest.schemaVersion);
      const snapshotId = sha.parse(repo.manifest.snapshotId);
      const databaseSha = sha.parse(repo.manifest.database.sha256);
      const receiptSha = sha.parse(repo.manifest.auditReceipt.sha256);
      const recordCount = repo.manifest.recordCount;
      const eligibleRecordCount = repo.manifest.eligibleRecordCount;

      const existing = this.db
        .prepare("SELECT * FROM packages WHERE manifest_sha = ?")
        .get(manifestSha) as
        | {
            manifest_sha: string;
            manifest_path: string;
            workspace_root: string;
            format: string;
            snapshot_id: string;
            database_sha: string;
            receipt_sha: string;
            record_count: number;
            eligible_record_count: number;
          }
        | undefined;

      if (existing) {
        if (
          existing.format !== format ||
          existing.snapshot_id !== snapshotId ||
          existing.database_sha !== databaseSha ||
          existing.receipt_sha !== receiptSha ||
          existing.record_count !== recordCount ||
          existing.eligible_record_count !== eligibleRecordCount
        ) {
          throw new Error(
            `Package re-registration integrity mismatch for manifest ${manifestSha}.`,
          );
        }
        const counts = this.db
          .prepare(
            `SELECT
              (SELECT COUNT(*) FROM card_lint_findings WHERE manifest_sha = ?) AS lint_count,
              (SELECT COUNT(*) FROM card_tags WHERE manifest_sha = ?) AS tag_count`,
          )
          .get(manifestSha, manifestSha) as { lint_count: number; tag_count: number };
        return {
          status: "already-registered",
          manifestSha,
          manifestPath: existing.manifest_path,
          format,
          snapshotId,
          recordCount,
          eligibleRecordCount,
          lintFindingCount: counts.lint_count,
          tagCount: counts.tag_count,
        };
      }

      const receiptPathAbs = path.resolve(
        resolvedRoot,
        ...repo.manifest.auditReceipt.relativePath.split("/"),
      );
      const receipt = JSON.parse(fs.readFileSync(receiptPathAbs, "utf8")) as {
        sources: Array<{
          sourceId: string;
          generationNodeVersion: string;
          auditNodeVersion: string;
          dependencies: Record<string, unknown>;
          dependenciesHash: string;
        }>;
      };
      const sourceById = new Map(receipt.sources.map((s) => [s.sourceId, s]));
      const inv = repo.inventory();

      const snapDbPath = path.resolve(
        resolvedRoot,
        ...repo.manifest.database.relativePath.split("/"),
      );
      const snapDb = new Database(snapDbPath, { readonly: true, fileMustExist: true });
      let cardPayloads: Array<{
        oracleId: string;
        sourceId: string;
        factsHash: string;
        dependenciesHash: string;
        semanticKey: string;
        profileHash: string;
        profileSchemaVersion: string;
        grammarVersion: string;
        generationNodeVersion: string;
        auditNodeVersion: string;
        eligible: number;
        findings: SemanticLintFinding[];
        tags: ReturnType<typeof extractProfileTags>;
      }> = [];

      try {
        const rows = snapDb
          .prepare("SELECT oracle_id, record_json FROM semantic_cards ORDER BY oracle_id")
          .all() as Array<{ oracle_id: string; record_json: string }>;
        const rowByOracle = new Map(
          rows.map((row) => [
            row.oracle_id,
            JSON.parse(row.record_json) as {
              sourceId: string;
              factsHash: string;
              dependenciesHash: string;
              semanticKey: string;
              profileHash: string;
              profile: { schemaVersion: string; oracleId: string };
            },
          ]),
        );

        cardPayloads = inv.map((item) => {
          const stored = rowByOracle.get(item.oracleId);
          const src = sourceById.get(item.sourceId);
          if (!stored || !src) {
            throw new Error(
              `Incomplete snapshot record or source metadata for oracle ${item.oracleId} in ${manifestSha}.`,
            );
          }
          const grammarVersion =
            typeof src.dependencies.grammarVersion === "string"
              ? src.dependencies.grammarVersion
              : "unknown";
          const findings = lintIntrinsicProfile(stored.profile);
          const tags = extractProfileTags(stored.profile, findings);
          return {
            oracleId: item.oracleId,
            sourceId: item.sourceId,
            factsHash: stored.factsHash,
            dependenciesHash: stored.dependenciesHash,
            semanticKey: item.semanticKey,
            profileHash: item.profileHash,
            profileSchemaVersion: stored.profile.schemaVersion,
            grammarVersion,
            generationNodeVersion: src.generationNodeVersion,
            auditNodeVersion: src.auditNodeVersion,
            eligible: item.eligibleForConsumption ? 1 : 0,
            findings,
            tags,
          };
        });
      } finally {
        snapDb.close();
      }

      const verifiedAt = options.verifiedAt ?? new Date().toISOString();
      let totalLintFindings = 0;
      let totalTags = 0;

      const insertPkg = this.db.prepare(`
        INSERT INTO packages (
          manifest_sha, manifest_path, workspace_root, format, snapshot_id,
          database_sha, receipt_sha, record_count, eligible_record_count, verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertCard = this.db.prepare(`
        INSERT INTO cards (
          manifest_sha, oracle_id, source_id, facts_hash, dependencies_hash,
          semantic_key, profile_hash, profile_schema_version, grammar_version,
          generation_node_version, audit_node_version, eligible
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertTag = this.db.prepare(`
        INSERT INTO card_tags (manifest_sha, oracle_id, tag_kind, tag_value)
        VALUES (?, ?, ?, ?)
      `);
      const insertFinding = this.db.prepare(`
        INSERT INTO card_lint_findings (
          manifest_sha, oracle_id, finding_index, code, severity, pointer, rule_basis, finding_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertLog = this.db.prepare(`
        INSERT INTO preparation_log (stage, subject_key, state, evidence_ref, notes, recorded_at)
        VALUES ('register', ?, 'succeeded', ?, ?, ?)
      `);

      const commit = this.db.transaction(() => {
        insertPkg.run(
          manifestSha,
          normalizedManifestPath,
          resolvedRoot,
          format,
          snapshotId,
          databaseSha,
          receiptSha,
          recordCount,
          eligibleRecordCount,
          verifiedAt,
        );
        for (const card of cardPayloads) {
          insertCard.run(
            manifestSha,
            card.oracleId,
            card.sourceId,
            card.factsHash,
            card.dependenciesHash,
            card.semanticKey,
            card.profileHash,
            card.profileSchemaVersion,
            card.grammarVersion,
            card.generationNodeVersion,
            card.auditNodeVersion,
            card.eligible,
          );
          for (const tag of card.tags) {
            insertTag.run(manifestSha, card.oracleId, tag.tagKind, tag.tagValue);
            totalTags += 1;
          }
          for (let idx = 0; idx < card.findings.length; idx += 1) {
            const f = card.findings[idx];
            insertFinding.run(
              manifestSha,
              card.oracleId,
              idx,
              f.code,
              f.severity,
              f.pointer,
              f.ruleBasis,
              JSON.stringify(f),
            );
            totalLintFindings += 1;
          }
        }
        insertLog.run(
          manifestSha,
          normalizedManifestPath,
          `Registered ${format} (${recordCount} cards, ${eligibleRecordCount} eligible, ${totalLintFindings} lint findings).`,
          verifiedAt,
        );
      });
      commit();

      return {
        status: "registered",
        manifestSha,
        manifestPath: normalizedManifestPath,
        format,
        snapshotId,
        recordCount,
        eligibleRecordCount,
        lintFindingCount: totalLintFindings,
        tagCount: totalTags,
      };
    } finally {
      repo.close();
    }
  }

  registerPolicy(
    rawPolicy: SemanticReusePolicy,
    registeredAt = new Date().toISOString(),
  ): {
    policySha: string;
    status: "registered" | "already-registered";
    policy: SemanticReusePolicy;
  } {
    const policy = semanticReusePolicySchema.parse(rawPolicy);
    const policySha = hash(policy);
    const canonicalJson = JSON.stringify(policy);

    const existing = this.db
      .prepare("SELECT policy_json FROM policies WHERE policy_sha = ?")
      .get(policySha) as { policy_json: string } | undefined;

    if (existing) {
      const existingParsed = semanticReusePolicySchema.parse(JSON.parse(existing.policy_json));
      if (hash(existingParsed) !== policySha) {
        throw new Error(`Policy hash collision or corruption for ${policySha}.`);
      }
      return { policySha, status: "already-registered", policy };
    }

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          "INSERT INTO policies (policy_sha, policy_id, policy_json, registered_at) VALUES (?, ?, ?, ?)",
        )
        .run(policySha, policy.policyId, canonicalJson, registeredAt);
      this.db
        .prepare(
          "INSERT INTO preparation_log (stage, subject_key, state, evidence_ref, notes, recorded_at) VALUES ('policy', ?, 'succeeded', ?, ?, ?)",
        )
        .run(policySha, policy.policyId, policy.description, registeredAt);
    });
    tx();

    return { policySha, status: "registered", policy };
  }

  getPolicy(policySha: string): SemanticReusePolicy {
    const row = this.db
      .prepare("SELECT policy_json FROM policies WHERE policy_sha = ?")
      .get(sha.parse(policySha)) as { policy_json: string } | undefined;
    if (!row) {
      throw new Error(`Semantic reuse policy not found in catalog: ${policySha}`);
    }
    const parsed = semanticReusePolicySchema.parse(JSON.parse(row.policy_json));
    if (hash(parsed) !== policySha) {
      throw new Error(`Stored policy hash mismatch for ${policySha}.`);
    }
    return parsed;
  }

  /**
   * Freezes a deterministic, auditable semantic selection manifest for a deck under
   * an explicit content-addressed policy.
   */
  selectForDeck(options: {
    deckId: string;
    policySha: string;
    cardDataset: { relativePath: string; sha256: string; dataVersion: string };
    facts: IntrinsicFacts[];
    createdAt?: string;
  }): FrozenCatalogSelection {
    const policy = this.getPolicy(options.policySha);
    const allowedFormats = new Set<PackageFormat>(policy.allowedFormats);
    const supportedSchemas = new Set<string>(policy.consumer.supportedProfileSchemas);
    const supportedGrammars = new Set<string>(policy.consumer.supportedGrammarVersions);
    const blockedLintCodes = new Set<SemanticLintCode>(policy.blockedLintCodes);

    const factByOracle = new Map<string, { fact: IntrinsicFacts; factsHash: string }>();
    for (const raw of options.facts) {
      const fact = intrinsicFactsSchema.parse(raw);
      const factsHash = hash(fact);
      const prev = factByOracle.get(fact.oracleId);
      if (prev && prev.factsHash !== factsHash) {
        throw new Error(`Conflicting facts for Oracle ${fact.oracleId} in deck selection input.`);
      }
      factByOracle.set(fact.oracleId, { fact, factsHash });
    }

    const sortedFacts = [...factByOracle.values()].sort((a, b) =>
      a.fact.oracleId.localeCompare(b.fact.oracleId),
    );

    const queryCandidates = this.db.prepare(`
      SELECT
        c.manifest_sha,
        p.manifest_path,
        p.workspace_root,
        p.format,
        p.database_sha,
        p.receipt_sha,
        c.oracle_id,
        c.source_id,
        c.facts_hash,
        c.dependencies_hash,
        c.semantic_key,
        c.profile_hash,
        c.profile_schema_version,
        c.grammar_version,
        c.generation_node_version,
        c.audit_node_version,
        c.eligible
      FROM cards c
      INNER JOIN packages p ON p.manifest_sha = c.manifest_sha
      WHERE c.oracle_id = ?
    `);

    const queryFindings = this.db.prepare(`
      SELECT finding_json
      FROM card_lint_findings
      WHERE manifest_sha = ? AND oracle_id = ?
      ORDER BY finding_index
    `);

    const entries: DeckSelectionEntry[] = [];
    const counts = {
      selected: 0,
      missing: 0,
      factsStale: 0,
      ineligible: 0,
      incompatible: 0,
      quarantined: 0,
      lintBlocked: 0,
      conflict: 0,
    };

    for (const { fact, factsHash } of sortedFacts) {
      const allRows = queryCandidates.all(fact.oracleId) as CandidateRow[];
      if (allRows.length === 0) {
        counts.missing += 1;
        entries.push({
          oracleId: fact.oracleId,
          name: fact.name,
          factsHash,
          disposition: "missing",
          selected: null,
          details: { candidateCount: 0 },
        });
        continue;
      }

      const matchingFacts = allRows.filter((row) => row.facts_hash === factsHash);
      if (matchingFacts.length === 0) {
        counts.factsStale += 1;
        entries.push({
          oracleId: fact.oracleId,
          name: fact.name,
          factsHash,
          disposition: "facts_stale",
          selected: null,
          details: {
            observedFactsHashes: [...new Set(allRows.map((r) => r.facts_hash))].sort(),
          },
        });
        continue;
      }

      const eligibleRows = matchingFacts.filter(
        (row) => row.eligible === 1 && allowedFormats.has(row.format),
      );
      if (eligibleRows.length === 0) {
        counts.ineligible += 1;
        entries.push({
          oracleId: fact.oracleId,
          name: fact.name,
          factsHash,
          disposition: "ineligible",
          selected: null,
          details: { matchingFactsCount: matchingFacts.length },
        });
        continue;
      }

      const compatibleRows = eligibleRows.filter(
        (row) =>
          supportedSchemas.has(row.profile_schema_version) &&
          supportedGrammars.has(row.grammar_version),
      );
      if (compatibleRows.length === 0) {
        counts.incompatible += 1;
        entries.push({
          oracleId: fact.oracleId,
          name: fact.name,
          factsHash,
          disposition: "incompatible",
          selected: null,
          details: {
            observedSchemas: [...new Set(eligibleRows.map((r) => r.profile_schema_version))].sort(),
            observedGrammars: [...new Set(eligibleRows.map((r) => r.grammar_version))].sort(),
          },
        });
        continue;
      }

      const quarantinedInfo: Array<{
        manifestSha: string;
        profileHash: string;
        reason: string;
        ruleBasis: string;
      }> = [];
      const lintBlockedInfo: Array<{
        manifestSha: string;
        profileHash: string;
        findings: SemanticLintFinding[];
      }> = [];
      const usableRows: CandidateRow[] = [];

      for (const candidate of compatibleRows) {
        const qRule = policy.quarantinedRecords.find((rule) =>
          matchesQuarantineRule(candidate, rule),
        );
        if (qRule) {
          quarantinedInfo.push({
            manifestSha: candidate.manifest_sha,
            profileHash: candidate.profile_hash,
            reason: qRule.reason,
            ruleBasis: qRule.ruleBasis,
          });
          continue;
        }

        const findingRows = queryFindings.all(
          candidate.manifest_sha,
          candidate.oracle_id,
        ) as Array<{
          finding_json: string;
        }>;
        const blockingFindings = findingRows
          .map((row) => semanticLintFindingSchema.parse(JSON.parse(row.finding_json)))
          .filter((finding) => blockedLintCodes.has(finding.code));

        if (blockingFindings.length > 0) {
          lintBlockedInfo.push({
            manifestSha: candidate.manifest_sha,
            profileHash: candidate.profile_hash,
            findings: blockingFindings,
          });
          continue;
        }

        usableRows.push(candidate);
      }

      if (usableRows.length === 0) {
        if (quarantinedInfo.length > 0) {
          counts.quarantined += 1;
          entries.push({
            oracleId: fact.oracleId,
            name: fact.name,
            factsHash,
            disposition: "quarantined",
            selected: null,
            details: { quarantined: quarantinedInfo, lintBlocked: lintBlockedInfo },
          });
        } else {
          counts.lintBlocked += 1;
          entries.push({
            oracleId: fact.oracleId,
            name: fact.name,
            factsHash,
            disposition: "lint_blocked",
            selected: null,
            details: { lintBlocked: lintBlockedInfo },
          });
        }
        continue;
      }

      const distinctProfiles = [...new Set(usableRows.map((r) => r.profile_hash))].sort();
      let pool = usableRows;
      let conflictResolutionApplied = false;

      if (distinctProfiles.length > 1) {
        const resolution = policy.conflictResolutions.find(
          (r) => r.oracleId === fact.oracleId && r.factsHash === factsHash,
        );
        if (!resolution || !distinctProfiles.includes(resolution.chosenProfileHash)) {
          counts.conflict += 1;
          entries.push({
            oracleId: fact.oracleId,
            name: fact.name,
            factsHash,
            disposition: "conflict",
            selected: null,
            details: {
              conflictingProfileHashes: distinctProfiles,
              candidates: usableRows.map((r) => ({
                manifestSha: r.manifest_sha,
                profileHash: r.profile_hash,
                grammarVersion: r.grammar_version,
                generationNodeVersion: r.generation_node_version,
              })),
            },
          });
          continue;
        }
        pool = usableRows.filter((r) => r.profile_hash === resolution.chosenProfileHash);
        conflictResolutionApplied = true;
      }

      pool.sort(compareCandidatesDeterministic);
      const chosen = pool[0];
      counts.selected += 1;
      entries.push({
        oracleId: fact.oracleId,
        name: fact.name,
        factsHash,
        disposition: "selected",
        selected: {
          oracleId: chosen.oracle_id,
          factsHash: chosen.facts_hash,
          manifestSha: chosen.manifest_sha,
          manifestPath: chosen.manifest_path,
          workspaceRoot: chosen.workspace_root,
          format: chosen.format,
          databaseSha: chosen.database_sha,
          receiptSha: chosen.receipt_sha,
          sourceId: chosen.source_id,
          semanticKey: chosen.semantic_key,
          profileHash: chosen.profile_hash,
          profileSchemaVersion: chosen.profile_schema_version,
          grammarVersion: chosen.grammar_version,
          generationNodeVersion: chosen.generation_node_version,
          auditNodeVersion: chosen.audit_node_version,
          equivalentCandidateCount: pool.length,
          conflictResolutionApplied,
        },
        details: {
          quarantinedSkipped: quarantinedInfo.length,
          lintBlockedSkipped: lintBlockedInfo.length,
        },
      });
    }

    const totalOracles = sortedFacts.length;
    const summary = {
      totalOracles,
      selected: counts.selected,
      missing: counts.missing,
      factsStale: counts.factsStale,
      ineligible: counts.ineligible,
      incompatible: counts.incompatible,
      quarantined: counts.quarantined,
      lintBlocked: counts.lintBlocked,
      conflict: counts.conflict,
      reusableRatio: totalOracles > 0 ? Number((counts.selected / totalOracles).toFixed(4)) : 0,
      completeForConsumption: totalOracles > 0 && counts.selected === totalOracles,
    };

    const createdAt = options.createdAt ?? new Date().toISOString();
    const body = {
      schemaVersion: "SemanticCatalogSelection@1" as const,
      deckId: options.deckId,
      policySha: options.policySha,
      policyId: policy.policyId,
      lintVersion: SEMANTIC_LINT_VERSION,
      cardDataset: options.cardDataset,
      createdAt,
      summary,
      entries,
    };

    return {
      ...body,
      selectionHash: hash(body),
    };
  }

  /**
   * Two-way blast-radius query: finds indexed Oracles matching a structural tag
   * (operation / rule_number / lint_code) and/or an Oracle text regex against the card DB.
   */
  findAffectedCards(options: {
    tagKind?: "operation" | "rule_number" | "ability_kind" | "lint_code";
    tagValue?: string;
    oracleTextRegex?: RegExp;
    cardDb?: Database.Database;
  }): ImpactQueryResult {
    const indexedOracles = (
      this.db.prepare("SELECT DISTINCT oracle_id FROM cards ORDER BY oracle_id").all() as Array<{
        oracle_id: string;
      }>
    ).map((r) => r.oracle_id);

    const matchedByTag = new Set<string>();
    if (options.tagKind && options.tagValue) {
      const tagRows = this.db
        .prepare("SELECT DISTINCT oracle_id FROM card_tags WHERE tag_kind = ? AND tag_value = ?")
        .all(options.tagKind, options.tagValue) as Array<{ oracle_id: string }>;
      for (const row of tagRows) matchedByTag.add(row.oracle_id);
    }

    const nameByOracle = new Map<string, string>();
    const matchedByText = new Set<string>();
    if (options.cardDb) {
      const lookupCard = options.cardDb.prepare(
        "SELECT name, oracle_text FROM cards WHERE oracle_id = ?",
      );
      for (const oracleId of indexedOracles) {
        const card = lookupCard.get(oracleId) as
          { name: string; oracle_text: string | null } | undefined;
        if (!card) continue;
        nameByOracle.set(oracleId, card.name);
        if (
          options.oracleTextRegex &&
          card.oracle_text &&
          options.oracleTextRegex.test(card.oracle_text)
        ) {
          matchedByText.add(oracleId);
        }
      }
    }

    const affectedSet = new Set<string>([...matchedByTag, ...matchedByText]);
    const sortedAffected = [...affectedSet].sort();

    const getOps = this.db.prepare(
      "SELECT DISTINCT tag_value FROM card_tags WHERE oracle_id = ? AND tag_kind = 'operation' ORDER BY tag_value",
    );
    const getLint = this.db.prepare(
      "SELECT DISTINCT tag_value FROM card_tags WHERE oracle_id = ? AND tag_kind = 'lint_code' ORDER BY tag_value",
    );
    const getManifests = this.db.prepare(
      "SELECT DISTINCT manifest_sha FROM cards WHERE oracle_id = ? ORDER BY manifest_sha",
    );

    let matchedByBothCount = 0;
    const cards = sortedAffected.map((oracleId) => {
      const inTag = matchedByTag.has(oracleId);
      const inText = matchedByText.has(oracleId);
      if (inTag && inText) matchedByBothCount += 1;
      return {
        oracleId,
        name: nameByOracle.get(oracleId) ?? null,
        matchedByTag: inTag,
        matchedByOracleText: inText,
        operations: (getOps.all(oracleId) as Array<{ tag_value: string }>).map((r) => r.tag_value),
        lintCodes: (getLint.all(oracleId) as Array<{ tag_value: string }>).map((r) => r.tag_value),
        manifestShas: (getManifests.all(oracleId) as Array<{ manifest_sha: string }>).map(
          (r) => r.manifest_sha,
        ),
      };
    });

    const totalUniqueOracles = indexedOracles.length;
    return {
      totalUniqueOracles,
      matchedByTagCount: matchedByTag.size,
      matchedByOracleTextCount: matchedByText.size,
      matchedByBothCount,
      affectedUniqueOracles: sortedAffected.length,
      blastRadiusRatio:
        totalUniqueOracles > 0
          ? Number((sortedAffected.length / totalUniqueOracles).toFixed(4))
          : 0,
      cards,
    };
  }

  listPackages() {
    return this.db
      .prepare("SELECT * FROM packages ORDER BY format DESC, manifest_sha ASC")
      .all() as Array<{
      manifest_sha: string;
      manifest_path: string;
      workspace_root: string;
      format: PackageFormat;
      snapshot_id: string;
      database_sha: string;
      receipt_sha: string;
      record_count: number;
      eligible_record_count: number;
      verified_at: string;
    }>;
  }

  listLintFindings(cardDb?: Database.Database) {
    const rows = this.db
      .prepare(
        `
        SELECT f.manifest_sha, p.manifest_path, f.oracle_id, f.code, f.severity, f.pointer, f.rule_basis, f.finding_json
        FROM card_lint_findings f
        INNER JOIN packages p ON p.manifest_sha = f.manifest_sha
        ORDER BY f.code, f.oracle_id, f.manifest_sha, f.finding_index
      `,
      )
      .all() as Array<{
      manifest_sha: string;
      manifest_path: string;
      oracle_id: string;
      code: string;
      severity: string;
      pointer: string;
      rule_basis: string;
      finding_json: string;
    }>;

    const nameLookup = cardDb
      ? cardDb.prepare("SELECT name, edhrec_rank FROM cards WHERE oracle_id = ?")
      : null;

    return rows.map((row) => {
      const card = nameLookup
        ? (nameLookup.get(row.oracle_id) as
            { name: string; edhrec_rank: number | null } | undefined)
        : undefined;
      return {
        manifestSha: row.manifest_sha,
        manifestPath: row.manifest_path,
        oracleId: row.oracle_id,
        cardName: card?.name ?? null,
        edhrecRank: card?.edhrec_rank ?? null,
        finding: semanticLintFindingSchema.parse(JSON.parse(row.finding_json)),
      };
    });
  }

  listIndexedOracleIds(options?: { eligibleOnly?: boolean }): string[] {
    const sql = options?.eligibleOnly
      ? "SELECT DISTINCT oracle_id FROM cards WHERE eligible = 1 ORDER BY oracle_id"
      : "SELECT DISTINCT oracle_id FROM cards ORDER BY oracle_id";
    return (this.db.prepare(sql).all() as Array<{ oracle_id: string }>).map((r) => r.oracle_id);
  }

  /**
   * Lists unique Oracle IDs that have at least one eligible, consumer-compatible,
   * non-quarantined record with zero policy-blocked semantic lint findings in the same package.
   */
  listCleanOracleIdsForPolicy(policySha: string): string[] {
    const policy = this.getPolicy(policySha);
    const allowedFormats = new Set<PackageFormat>(policy.allowedFormats);
    const supportedSchemas = new Set<string>(policy.consumer.supportedProfileSchemas);
    const supportedGrammars = new Set<string>(policy.consumer.supportedGrammarVersions);
    const blockedLintCodes = new Set<SemanticLintCode>(policy.blockedLintCodes);

    const rows = this.db
      .prepare(
        `
        SELECT
          c.manifest_sha,
          p.manifest_path,
          p.workspace_root,
          p.format,
          p.database_sha,
          p.receipt_sha,
          c.oracle_id,
          c.source_id,
          c.facts_hash,
          c.dependencies_hash,
          c.semantic_key,
          c.profile_hash,
          c.profile_schema_version,
          c.grammar_version,
          c.generation_node_version,
          c.audit_node_version,
          c.eligible
        FROM cards c
        INNER JOIN packages p ON p.manifest_sha = c.manifest_sha
        WHERE c.eligible = 1
      `,
      )
      .all() as CandidateRow[];

    const blockedPairs = new Set<string>();
    if (blockedLintCodes.size > 0) {
      const findingRows = this.db
        .prepare("SELECT manifest_sha, oracle_id, code FROM card_lint_findings")
        .all() as Array<{ manifest_sha: string; oracle_id: string; code: string }>;
      for (const f of findingRows) {
        if (blockedLintCodes.has(f.code as SemanticLintCode)) {
          blockedPairs.add(`${f.manifest_sha}:${f.oracle_id}`);
        }
      }
    }

    const cleanOracles = new Set<string>();
    for (const row of rows) {
      if (!allowedFormats.has(row.format)) continue;
      if (!supportedSchemas.has(row.profile_schema_version)) continue;
      if (!supportedGrammars.has(row.grammar_version)) continue;
      if (policy.quarantinedRecords.some((rule) => matchesQuarantineRule(row, rule))) continue;
      if (blockedPairs.has(`${row.manifest_sha}:${row.oracle_id}`)) continue;
      cleanOracles.add(row.oracle_id);
    }

    return [...cleanOracles].sort((a, b) => a.localeCompare(b));
  }

  stats(): CatalogStats {
    const base = this.db
      .prepare(
        `
        SELECT
          (SELECT COUNT(*) FROM packages) AS packages,
          (SELECT COUNT(*) FROM cards) AS card_rows,
          (SELECT COUNT(DISTINCT oracle_id) FROM cards) AS unique_oracles,
          (SELECT COUNT(DISTINCT oracle_id) FROM cards WHERE eligible = 1) AS unique_eligible_oracles,
          (SELECT COUNT(*) FROM policies) AS policies,
          (SELECT COUNT(*) FROM card_tags) AS tag_rows,
          (SELECT COUNT(*) FROM card_lint_findings) AS lint_finding_rows,
          (SELECT COUNT(DISTINCT oracle_id) FROM card_lint_findings) AS oracles_with_lint_findings
      `,
      )
      .get() as {
      packages: number;
      card_rows: number;
      unique_oracles: number;
      unique_eligible_oracles: number;
      policies: number;
      tag_rows: number;
      lint_finding_rows: number;
      oracles_with_lint_findings: number;
    };

    const lintRows = this.db
      .prepare(
        "SELECT code, COUNT(*) AS cnt FROM card_lint_findings GROUP BY code ORDER BY cnt DESC, code ASC",
      )
      .all() as Array<{ code: string; cnt: number }>;
    const lintCountsByCode: Record<string, number> = {};
    for (const row of lintRows) lintCountsByCode[row.code] = row.cnt;

    const topOps = this.db
      .prepare(
        `
        SELECT tag_value AS operation, COUNT(*) AS card_rows, COUNT(DISTINCT oracle_id) AS unique_oracles
        FROM card_tags
        WHERE tag_kind = 'operation'
        GROUP BY tag_value
        ORDER BY unique_oracles DESC, tag_value ASC
        LIMIT 25
      `,
      )
      .all() as Array<{ operation: string; card_rows: number; unique_oracles: number }>;

    return {
      packages: base.packages,
      cardRows: base.card_rows,
      uniqueOracles: base.unique_oracles,
      uniqueEligibleOracles: base.unique_eligible_oracles,
      policies: base.policies,
      tagRows: base.tag_rows,
      lintFindingRows: base.lint_finding_rows,
      oraclesWithLintFindings: base.oracles_with_lint_findings,
      lintCountsByCode,
      topOperations: topOps.map((r) => ({
        operation: r.operation,
        cardRows: r.card_rows,
        uniqueOracles: r.unique_oracles,
      })),
    };
  }

  /**
   * Computes a deterministic content digest of the indexed package/card/tag/lint state
   * so index rebuilds from explicit package manifests can be proven identical.
   */
  indexStateHash(): string {
    const packages = this.db
      .prepare(
        "SELECT manifest_sha, format, snapshot_id, database_sha, receipt_sha, record_count, eligible_record_count FROM packages ORDER BY manifest_sha",
      )
      .all();
    const cards = this.db
      .prepare(
        "SELECT manifest_sha, oracle_id, source_id, facts_hash, dependencies_hash, semantic_key, profile_hash, profile_schema_version, grammar_version, generation_node_version, audit_node_version, eligible FROM cards ORDER BY manifest_sha, oracle_id",
      )
      .all();
    const tags = this.db
      .prepare(
        "SELECT manifest_sha, oracle_id, tag_kind, tag_value FROM card_tags ORDER BY manifest_sha, oracle_id, tag_kind, tag_value",
      )
      .all();
    const findings = this.db
      .prepare(
        "SELECT manifest_sha, oracle_id, finding_index, code, severity, pointer, rule_basis FROM card_lint_findings ORDER BY manifest_sha, oracle_id, finding_index",
      )
      .all();
    return hash({ packages, cards, tags, findings });
  }

  close() {
    this.db.close();
  }
}
