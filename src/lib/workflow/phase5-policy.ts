import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import snapshotDocument from "../../../config/policies/commander-brackets-2026-02-09.json";
import {
  commanderBracketPolicySnapshotSchema,
  type CommanderBracketPolicySnapshot,
} from "@/lib/workflow/contracts";

export function hashPolicySourceDocument(contents: string | Buffer): string {
  const normalized = contents.toString().replaceAll("\r\n", "\n");
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

function verifySourceDocument(snapshot: CommanderBracketPolicySnapshot): void {
  const documentPath = path.resolve(process.cwd(), snapshot.sourceDocument);
  const contents = fs.readFileSync(documentPath);
  const actualHash = hashPolicySourceDocument(contents);
  if (actualHash !== snapshot.sourceDocumentSha256) {
    throw new Error(
      `Commander Bracket policy document hash mismatch: expected ${snapshot.sourceDocumentSha256}, received ${actualHash}.`,
    );
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const parsedSnapshot = commanderBracketPolicySnapshotSchema.parse(snapshotDocument);
verifySourceDocument(parsedSnapshot);

export const COMMANDER_BRACKET_POLICY_SNAPSHOT = deepFreeze(parsedSnapshot);

export function loadCommanderBracketPolicySnapshot(): CommanderBracketPolicySnapshot {
  verifySourceDocument(COMMANDER_BRACKET_POLICY_SNAPSHOT);
  return structuredClone(COMMANDER_BRACKET_POLICY_SNAPSHOT);
}
