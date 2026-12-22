import {
  MAX_IMPORT_BYTES,
  parseDeckInput,
  type InputFormat,
  type DeckInputResult,
} from "@/modules/deck-management/import/deck-input";
import type { ExportProfileId } from "@/modules/deck-management/import/deck-export-profiles";
export async function readDeckFile(
  file: Pick<File, "size" | "name" | "arrayBuffer">,
  format: InputFormat = "auto",
  profile: ExportProfileId = "generic",
  commanderCount: 1 | 2 = 1,
): Promise<DeckInputResult> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error("Deck files must be 2 MB or smaller.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new Error("Deck files must be 2 MB or smaller.");
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : "utf-8";
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Unsupported file encoding. Save the deck as UTF-8 or BOM-marked UTF-16.");
  }
  return parseDeckInput(text, { format, filename: file.name, profile, commanderCount });
}
