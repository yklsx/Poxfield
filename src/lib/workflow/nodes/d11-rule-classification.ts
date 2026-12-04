import { z } from "zod";
import {
  oracleTagSchema,
  type OracleTag,
  type OracleTagRepository,
} from "@/lib/scryfall-oracle-tags";
import {
  NodeExecutionError,
  evidenceRefSchema,
  resolvedDeckSnapshotSchema,
  type NodeManifest,
  type ResolvedDeckSnapshot,
} from "@/lib/workflow/contracts";

export const oracleTagClassificationTagSchema = oracleTagSchema.extend({
  evidence: evidenceRefSchema,
});

export const oracleTagClassificationSchema = z.object({
  oracleId: z.string().min(1),
  name: z.string().min(1),
  tags: z.array(oracleTagClassificationTagSchema),
});

export const oracleTagClassificationResultSchema = z.object({
  oracleTagDataVersion: z.string().min(1),
  classifications: z.array(oracleTagClassificationSchema),
  untaggedOracleIds: z.array(z.string().min(1)),
});

export type OracleTagClassificationResult = z.infer<
  typeof oracleTagClassificationResultSchema
>;

export const D11_ORACLE_TAG_CLASSIFICATION_MANIFEST: NodeManifest = {
  nodeId: "D-11",
  version: "2.1.0",
  kind: "deterministic",
  responsibility: "Return direct Scryfall Oracle Tags without mapping, inheritance, or inference.",
  inputSchema: "ResolvedDeckSnapshot@1 + OracleTagDataVersion@1",
  outputSchema: "OracleTagClassificationResult@1",
  dependencies: ["I-04"],
  cachePolicy: "snapshot-hash + oracle-tag-data-version + node-version",
  timeoutMs: 5_000,
  failurePolicy: "abort-workflow",
  owner: "workflow",
};

function tagEvidence(
  oracleId: string,
  tag: z.infer<typeof oracleTagSchema>,
  oracleTagDataVersion: string
) {
  return evidenceRefSchema.parse({
    evidenceId: `scryfall-oracle-tag:${oracleTagDataVersion}:${tag.id}:${oracleId}`,
    sourceType: "scryfall_oracle_tag",
    sourceId: tag.id,
    locator: `oracle_tags/${tag.id}/taggings/${oracleId}`,
    excerpt: `${tag.label} (${tag.slug}); weight=${tag.weight}; data=${oracleTagDataVersion}`,
    relation: "supports",
  });
}

export function classifyOracleTags(
  snapshot: ResolvedDeckSnapshot,
  oracleTagDataVersion: string,
  repository: OracleTagRepository
): OracleTagClassificationResult {
  const parsedSnapshot = resolvedDeckSnapshotSchema.parse(snapshot);
  if (!oracleTagDataVersion.trim()) {
    throw new NodeExecutionError({
      nodeId: "D-11",
      code: "ORACLE_TAG_VERSION_MISSING",
      severity: "error",
      message: "D-11 requires an Oracle Tag data version.",
    });
  }
  if (repository.version !== oracleTagDataVersion) {
    throw new NodeExecutionError({
      nodeId: "D-11",
      code: "ORACLE_TAG_VERSION_MISMATCH",
      severity: "error",
      message: `Requested Oracle Tag data ${oracleTagDataVersion}, but repository ${repository.version} is loaded.`,
      details: {
        requestedVersion: oracleTagDataVersion,
        repositoryVersion: repository.version,
      },
    });
  }

  const cards = [...parsedSnapshot.commanders, ...parsedSnapshot.mainboard];
  let tagsByOracleId: Map<string, OracleTag[]>;
  try {
    tagsByOracleId = repository.getByOracleIds(cards.map((card) => card.oracleId));
  } catch (error) {
    throw new NodeExecutionError({
      nodeId: "D-11",
      code: "ORACLE_TAG_REPOSITORY_FAILED",
      severity: "error",
      message: "D-11 could not read the pinned Oracle Tag repository.",
      details: {
        reason: error instanceof Error ? error.message : String(error),
        repositoryVersion: repository.version,
      },
    });
  }
  const classifications = cards.map((card) => {
    const seenTagIds = new Set<string>();
    const tags = (tagsByOracleId.get(card.oracleId) ?? [])
      .map((tag) => {
        const parsed = oracleTagSchema.safeParse(tag);
        if (!parsed.success) {
          throw new NodeExecutionError({
            nodeId: "D-11",
            code: "ORACLE_TAG_RECORD_INVALID",
            severity: "error",
            message: `Oracle Tag data for ${card.name} contains an invalid direct tagging.`,
            cardOracleId: card.oracleId,
            details: { repositoryVersion: repository.version },
          });
        }
        return parsed.data;
      })
      .map((tag) => {
        if (seenTagIds.has(tag.id)) {
          throw new NodeExecutionError({
            nodeId: "D-11",
            code: "ORACLE_TAG_DUPLICATE",
            severity: "error",
            message: `Oracle Tag data for ${card.name} contains duplicate tag ${tag.id}.`,
            cardOracleId: card.oracleId,
            details: { tagId: tag.id, repositoryVersion: repository.version },
          });
        }
        seenTagIds.add(tag.id);
        return tag;
      })
      .sort((left, right) => left.slug.localeCompare(right.slug) || left.id.localeCompare(right.id))
      .map((tag) => {
        return {
          ...tag,
          evidence: tagEvidence(card.oracleId, tag, oracleTagDataVersion),
        };
      });
    return { oracleId: card.oracleId, name: card.name, tags };
  });

  return oracleTagClassificationResultSchema.parse({
    oracleTagDataVersion,
    classifications,
    untaggedOracleIds: classifications
      .filter((classification) => classification.tags.length === 0)
      .map((classification) => classification.oracleId),
  });
}
