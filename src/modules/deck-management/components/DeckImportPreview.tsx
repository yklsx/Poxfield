import type { DeckInputResult } from "@/modules/deck-management/import/deck-input";
import type { ImportZone } from "@/modules/deck-management/import/deck-input";
import { EXPORT_PROFILES } from "@/modules/deck-management/import/deck-export-profiles";
const labels: Record<ImportZone, string> = {
  commanders: "Commander",
  mainboard: "Main Deck",
  sideboard: "Sideboard",
  maybeboard: "Considering",
  companions: "Companion",
};
export function DeckImportPreview({
  input,
}: {
  input: Pick<DeckInputResult, "zones" | "warnings" | "exportProfile"> & {
    issues?: DeckInputResult["issues"];
  };
}) {
  const count = (zone: ImportZone) =>
      input.zones[zone].reduce((total, entry) => total + entry.quantity, 0),
    issues = input.issues ?? [];
  const issueItems = issues.map((issue, index) => (
    <li key={index}>
      Line {issue.line}: {issue.reason}
      {issue.text && <code>{issue.text}</code>}
    </li>
  ));
  const remainingIssues = issueItems.slice(20);
  return (
    <section className="wb-import-preview" aria-label="Import preview">
      <div className="wb-section-title">
        <h2>Import preview</h2>
        <span>{`${count("commanders") + count("mainboard")} cards in deck · ${count("sideboard")} sideboard · ${count("maybeboard")} considering · ${count("companions")} companion`}</span>
      </div>
      {input.exportProfile?.id === "moxfield-copy" && (
        <p className="wb-caption">
          Moxfield → Copy for Moxfield · {input.exportProfile.commanderCount} commander position(s)
          · printing set and collector number preserved
        </p>
      )}
      {input.exportProfile && !["generic", "moxfield-copy"].includes(input.exportProfile.id) && (
        <p className="wb-caption">
          {EXPORT_PROFILES.find((value) => value.id === input.exportProfile?.id)?.label} ·{" "}
          {input.exportProfile.commanderCount} commander(s) read from the separated command-zone
          block.
        </p>
      )}
      {Object.values(input.zones)
        .flat()
        .some((entry) => !entry.setCode && !entry.printingId) && (
        <p className="wb-caption">
          Cards without a specified version use the latest released English printing in the local
          snapshot. Explicit versions are preserved.
        </p>
      )}
      {issues.length > 0 && (
        <div className="wb-error" role="alert">
          <strong>
            Correct {issues.length} import {issues.length === 1 ? "error" : "errors"} before saving.
          </strong>
          <ul>{issueItems.slice(0, 20)}</ul>
          {remainingIssues.length > 0 && (
            <details>
              <summary>
                Show {remainingIssues.length} more{" "}
                {remainingIssues.length === 1 ? "error" : "errors"}
              </summary>
              <ul>{remainingIssues}</ul>
            </details>
          )}
        </div>
      )}
      {input.warnings.map((warning) => (
        <p className="wb-notice" role="status" key={warning}>
          {warning}
        </p>
      ))}
      <div className="wb-import-zones">
        {(Object.keys(labels) as ImportZone[])
          .filter((zone) => input.zones[zone].length)
          .map((zone) => (
            <details key={zone} open={zone === "commanders"}>
              <summary>
                {labels[zone]} ({count(zone)})
              </summary>
              <ul>
                {input.zones[zone].slice(0, 12).map((entry, index) => (
                  <li key={index}>
                    <span>
                      {entry.quantity} {entry.name}
                    </span>
                    {entry.setCode && (
                      <small>
                        {entry.setCode.toUpperCase()}
                        {entry.collectorNumber ? ` #${entry.collectorNumber}` : ""}
                        {entry.foil ? " · foil" : ""}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
              {input.zones[zone].length > 12 && (
                <p className="wb-caption">{input.zones[zone].length - 12} more entries.</p>
              )}
            </details>
          ))}
      </div>
    </section>
  );
}
