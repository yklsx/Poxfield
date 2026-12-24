import fs from "node:fs";
import path from "node:path";

let eventSeq = 0;

function sanitizeSlug(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 64) || "event";
}

/**
 * Opt-in local developer feedback recorder controlled strictly by POX_LLM_FEEDBACK_LOG_DIR.
 * Writes sanitized telemetry and model outputs into an ignored .runtime directory for
 * prompt/token/latency review. Never writes credentials or API keys.
 */
export function recordLocalFeedback(
  category: "llm-calls" | "analysis-runs" | "assistant-turns",
  label: string,
  payload: Record<string, unknown>,
  summary?: Record<string, unknown>,
): string | null {
  const dir = process.env.POX_LLM_FEEDBACK_LOG_DIR?.trim();
  if (!dir) return null;
  try {
    const root = path.resolve(dir);
    const subDir = path.join(root, category);
    fs.mkdirSync(subDir, { recursive: true });
    eventSeq += 1;
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    const seq = String(eventSeq).padStart(4, "0");
    const fileName = `${stamp}-${seq}-${sanitizeSlug(label)}.json`;
    const fullPath = path.join(subDir, fileName);

    const record = {
      recordedAt: now.toISOString(),
      category,
      label,
      ...payload,
    };
    fs.writeFileSync(fullPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");

    const line = JSON.stringify({
      recordedAt: record.recordedAt,
      category,
      label,
      file: `${category}/${fileName}`,
      ...(summary ?? {}),
    });
    fs.appendFileSync(path.join(root, "events.jsonl"), `${line}\n`, "utf8");
    return fullPath;
  } catch {
    // Telemetry must never break the primary request path.
    return null;
  }
}
