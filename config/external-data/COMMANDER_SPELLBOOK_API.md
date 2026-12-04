# Commander Spellbook public API usage record

## Source and published usage terms

- **Service**: Commander Spellbook public backend API
- **API root**: <https://backend.commanderspellbook.com/>
- **OpenAPI schema**: <https://backend.commanderspellbook.com/schema/> (contract verified against OpenAPI `7.3.4`; original capture SHA-256 `231273dc43b683e210454fd678d1fc75cedc9e5dfc0859b27dd879596eaea00c`)
- **Owner authorization**: Enabled on 2026-09-11 for sparse, per-deck runtime queries; expanded on 2026-10-30 and 2026-12-01 to retain official procedure and structured metadata fields within the same public API terms.
- **Usage terms**: Sparse, unauthenticated external-tool usage is explicitly documented on the API root and OpenAPI description, requiring an identifying `User-Agent`, rate-limit respect (HTTP 429 handling without retry storms), and attribution linking to [Commander Spellbook](https://commanderspellbook.com). Bulk consumers are directed to published JSON exports rather than paginating the whole API.
- **License / redistribution boundary**: The backend source MIT license is **not** treated as a database redistribution license. `redistribution` is conservatively recorded as `prohibited`; pox does **not** mirror, bundle, or commit Commander Spellbook datasets to the repository.

## pox integration boundary

1. **Single deck-bound capture (`POST /find-my-combos`)**:
   - Native adapter (`spellbook-procedure-http@1`, `src/lib/analysis-v2/spellbook-procedure-http.ts`) and V2 metadata extractor (`src/modules/deck-analysis/02-advanced-analysis/combos/spellbook-metadata-v2.ts`) issue one deck-bound POST per explicit analysis attempt using `User-Agent: pox/0.1.0 (Commander deck analysis)`.
   - Only current `included` variants are normalized into candidates; `almostIncluded` and commander-changing suggestions are excluded.
   - Strict failure rules: HTTP 429/503, schema drift, incomplete pagination, budget exceedance, or invalid/missing required fields fail immediately without automatic retry, alternate endpoints, or fallback.
2. **Retained official fields (V2 deterministic combo pipeline)**:
   - Procedure & requirement fields: `description`, `manaNeeded`, `easyPrerequisites`, `notablePrerequisites`, `notes`, `produces`, and per-component `quantity`, `zoneLocations`, `usedFace` (1-based nullable), `mustBeCommander`, and zone states.
   - Structured metadata fields (`spellbook-metadata-v2.ts`): official `bracketTag` (`R`/`S`/`P`/`O`/`C`/`E`/`B`), `manaValueNeeded`, and normalized `features` (including feature status `HU`/`PU`/`H`/`C`/`S`) consumed deterministically by `S-23@5.0.0` and `ComboFeatureScorePolicy@1`.
   - Local-only template evaluation: `D-13@2.2.0` resolves `requires` templates strictly against local Scryfall card facts using token-level Scryfall query evaluation and Kleene three-valued logic (`true | false | unknown`), without online Scryfall card/template calls.
3. **Provenance & storage**:
   - Normalized records, concrete template bindings, capture timestamp, API contract version, and SHA-256 hashes of request/response bytes are frozen for the attempt (`ExternalComboSnapshot@2` / `SpellbookVariantMetadataSnapshot`). Raw API responses are not committed or bundled.
   - Required attribution: *Combo data provided by [Commander Spellbook](https://commanderspellbook.com).*
