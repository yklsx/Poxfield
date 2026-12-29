# pox

**English** | [简体中文](README.zh-CN.md)

pox is a local-first MTG Commander (EDH) deck manager, auditable deck evaluator, and conversational deck-building assistant. Players import and edit deck lists in a full-canvas workbench, run a four-module analysis against the current deck snapshot so every conclusion traces back to deterministic or audited evidence, and unlock the Assistant to discuss card choices and generate constraint-checked swap proposals that the player explicitly reviews and applies.

This repository showcases the design and implementation of the project. Because local card databases, compiled semantic catalogs, and a small set of gitignored internal schema/weight files are excluded, a fresh clone cannot be started directly or run the full pipeline out of the box. See [Repository scope and known limitations](#repository-scope-and-known-limitations).

## Product components

| Component | Goal | Status |
|---|---|---|
| Deck management | Import, identify, view, edit, version, save and export deck lists in a full-canvas English workbench | Complete |
| Deck analysis | Understand capabilities, combos, synergies and game plan; report an explainable pure-structural power estimate, independent official Bracket and evidence confidence | Implemented & connected in workbench UI |
| Assistant | Conversational Commander advisor with a per-deck decision dossier, local retrieval, and on-demand two-layer swap proposals verified by deterministic rules, policy and USD budget checks | Implemented & connected in workbench UI |

All three components share one data foundation (`Scryfall` local SQLite + `CR-IR` static rules + deterministic `ForgeCardIR@1` compiler + Commander Spellbook per-deck snapshots) and one declarative LangGraph.js workflow engine. Raising consistency, lowering power/Bracket, preserving theme, improving resilience, and controlling budget are treated as equal goals; the system never defaults to pushing power higher.

## Analysis and assistant pipeline

An analysis runs four versioned modules in order (`Basic@9 -> Advanced@6 -> Review V46 -> Report V37`). In Module 2, the initial game plan (`S-24`), known combos (`D-13 -> S-23`), and deterministic Forge synergy engine (`S-21@7.0.0`) run in parallel, followed by bounded engine discovery (`S-25`) before handing off to Module 3. Once a snapshot succeeds, the player unlocks Assistant V2 (`ASSISTANT_WORKFLOW_V2`):

```mermaid
flowchart TD
    D["Data foundation<br/>(Scryfall SQLite + ForgeCardIR@1 + CR-IR)"] --> M1["Module 1<br/>Basic analysis (0-LLM)"]
    M1 --> P["Module 2A<br/>Initial plan (S-24 · LLM)"]
    M1 --> C["Module 2B<br/>Known combos (D-13/S-23 · 0-LLM)"]
    M1 --> S["Module 2C<br/>Synergies (S-21@7.0.0 · 0-LLM)"]
    C --> E["Module 2D<br/>Engine discovery (S-25 · LLM)"]
    S --> E
    P --> M3["Module 3<br/>Review & evaluation (Review V46)"]
    E --> M3
    M3 --> M4["Module 4<br/>Report & Assistant pack (Report V37 · 0-LLM)"]
    M4 --> A["Assistant V2<br/>Conversational advisor & swap proposals"]
```

Re-analysis after deck edits is always explicitly triggered by the player (no automatic background loop).

| Module | Responsibility | Entry point |
|---|---|---|
| Data foundation | Local Scryfall card/printing/alias/`oracle_tags` SQLite queries, static Comprehensive Rules (`CR-IR`), deterministic `ForgeCardIR@1` compiler (`forge-compiler/`), and read-only catalog consumer | [`src/modules/data-foundation/`](src/modules/data-foundation/) |
| Deck management | Multi-source import, printing selection, autosave, immutable version history, local statistics, and full-canvas three-mode workbench (`Deck Editor` / `Analysis` / `AI Assistant`) | [`src/modules/deck-management/`](src/modules/deck-management/) |
| 1 Basic analysis | Legality checks (`I-03`), card facts (`D-10`), native `ForgeCardIR@1` role/search-pool extraction (`B-01`, `BasicRolePolicy@4` 8×56 fine roles + `structuralTraits`), three-view mana curve & Kuhn/MC castability (`D-12`), and static Bracket floor (`BasicAnalysisHandoff@9`) | [`01-basic-analysis/`](src/modules/deck-analysis/01-basic-analysis/) |
| 2 Advanced analysis | Parallel `S-24` initial plan (LLM), deterministic `D-13 -> S-23` Spellbook combo evaluation (0-LLM), native `ForgeCardIR@1` deterministic `S-21@7.0.0` synergy/anti-synergy/chain/loop/anchor engine (0-LLM), bounded `S-25` engine discovery (LLM), and archetype classifier (`AdvancedAnalysisHandoff@6`) | [`02-advanced-analysis/`](src/modules/deck-analysis/02-advanced-analysis/) |
| 3 Review and evaluation | Batched bounded rules audit (`A-31`, LLM), deterministic final ledger (`A-32`), 100-card joint feasibility (`D-14`), fine-event deduplicated feature aggregation (`R-40`), pure-structural 6-axis heuristic power + asymmetric envelope (`R-41@3.0.0`, `HeuristicPowerPolicy@3`, `ManaHorizonPolicy@2`), independent `2026-12-14` Commander Bracket evaluation (`R-42`), evidence confidence (`R-43`), and zero-leak handoff (`REVIEW_WORKFLOW_V46`) | [`03-review-and-evaluation/`](src/modules/deck-analysis/03-review-and-evaluation/) |
| 4 Report and analysis pack | Zero-LLM English player report (`P-51`, interactive [`AnalysisReportView.tsx`](src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx)), snapshot-locked `AssistantAnalysisPack@1` (`P-52`), same-deck version diff (`DeckVersionDiffV2@1`), workbench runner/store, and dual-channel recursive privacy gate (`REPORT_WORKFLOW_V37`) | [`04-report/`](src/modules/deck-analysis/04-report/) |
| Assistant | `ASSISTANT_WORKFLOW_V2` SSE streaming advisor, `DeckDecisionDossier@1` persistence, `AssistantDerivedIndex@5` (32k Forge roles/signals + bidirectional `DeckHas`/`DeckNeeds`/`DeckHints` synergy retrieval), on-demand two-layer swap proposals, deterministic legality/policy/USD-budget validation, localized hover card previews, and atomic apply with rollback | [`src/modules/assistant/`](src/modules/assistant/) |

All workflows compile declaratively via [`src/lib/workflow/engine.ts`](src/lib/workflow/engine.ts) (LangGraph.js); the engine never hard-codes business routes by node ID.

## Implementation status

| Part | Status | Details |
|---|---|---|
| Deck management workbench | Complete | Full-canvas three-mode workbench (`Deck Editor` / `Analysis` / `AI Assistant`), multi-source import, printing picker, autosave, immutable version history, and export. |
| Deterministic data & rules foundation | Complete | Local Scryfall snapshot (32,643 Commander-legal Oracles + multilingual printings/aliases + `oracle_tags`), static `CR-IR` rules, and deterministic `ForgeCardIR@1` compiler (32,642 / 32,643 = 99.997% coverage, 0 per-card LLM calls). |
| Four analysis modules (M1–M4) & workbench UI | Implemented & live-verified locally | Connected end to end via `/api/decks/analyze` with `analysisDeckKey` caching, interactive report panel, and `DeckVersionDiffV2@1` version comparison. Validated across 407 decks (388 unique) for 0-LLM distribution behavior plus live-LLM CLI and browser workbench runs. |
| Assistant V2 (`ASSISTANT_WORKFLOW_V2`) | Implemented & live-verified locally | Connected via `/api/assistant/chat` (SSE) and `/api/assistant/propose` with `AssistantDerivedIndex@5`, `DeckDecisionDossier@1`, localized hover previews, deterministic validation, atomic apply, and rollback. |
| Production provider certification | Pending | Live OpenAI-compatible provider has been exercised on representative decks and full browser loops, but multi-deck fault-injection, cost, and production release certification remain to be finalized. |

## Design principles

- **Deterministic card semantics; bounded deck-level LLMs.** Single-card semantics (`ForgeCardIR@1` + `CR-IR`), role extraction, mana simulation, synergy detection, combo valuation, ledger adjudication, joint feasibility, power/Bracket/confidence math, report assembly, and swap validation are 100% deterministic code. Online LLM calls are confined to deck-level reasoning (`S-24`, `S-25`, batched `A-31`) and Assistant dialogue/proposals.
- **Fail strictly.** Workflows compile from versioned configuration. When any required provider, dataset, contract, or invariant fails, execution aborts with a typed error—no silent retries, model switching, partial reports, or historical fallback.
- **Power, Bracket, and evidence confidence stay decoupled.** `R-41` (`calibrationStatus: "uncalibrated"`), `R-42` (`floorBracket` vs `gameplayBracket` under the `2026-12-14` Commander Brackets policy), and `R-43` are computed and reported independently.
- **Zero-leak player boundary.** Internal scores, subtotals, weights, edge scores, raw DTOs, and internal DSL tags are blocked by recursive privacy gates before reaching player UI, APIs, exports, reports, or outbound Assistant LLM payloads.
- **Not detected does not mean absent.** Deterministic engines state only what was covered; unmapped abilities are surfaced transparently rather than silently dropped.

## Directory layout

```text
src/app/                      Next.js App Router pages and API routes
src/modules/                  Domain modules, UI components, and tests
  data-foundation/            Scryfall SQLite reader, CR-IR rules, ForgeCardIR@1 compiler & consumer
  deck-management/            Deck import, editing, version history, and workbench UI
  deck-analysis/              Four analysis modules (01-basic to 04-report)
  assistant/                  Assistant V2 workflow, retrieval index, validator, and UI
  workflow-and-evidence/      Shared workflow content-identity regression tests
src/lib/                      Declarative LangGraph engine, intake/mana nodes, Spellbook HTTP adapter, math kernels
scripts/                      Card data, Forge compiler, benchmark, evaluation, and architecture guard scripts
tests/                        Deck corpus and fixed verification fixtures
config/                       Frozen policy snapshots, external data boundaries, implementation map
docs/modules/                 Auto-synced implementation inventories for each module
```

[`config/implementation-map.json`](config/implementation-map.json) maps every tracked file under `src/`, `scripts/`, and `tests/` to its owning module. After adding, moving, or removing files, update the map, run `npm run structure:sync-docs`, and verify with `npm run structure:check`.

## Tech stack

- TypeScript 5
- Next.js 16 (App Router), React 19, Tailwind CSS 4
- Zod 4, for strict node and handoff contracts
- LangGraph.js, for declarative workflow compilation and execution
- better-sqlite3, for local read-only card/semantic/derived SQLite indexes and analysis run storage
- IndexedDB (`idb-keyval`), for local browser deck lists, immutable version history, and decision dossiers
- Vitest & Playwright Core
- Node.js 22

## External data

Card facts are built locally from Scryfall bulk data; single-card semantics are compiled offline from upstream Forge declarative card scripts (GPL-3.0, stored locally under gitignored `.runtime/forge-upstream/`); known combos are captured per deck from the Commander Spellbook public API at analysis time. None of these external datasets are mirrored or redistributed in this repository; boundaries are recorded under [`config/external-data/`](config/external-data/). Card images link directly to the Scryfall URL of the selected printing.

## Repository scope and known limitations

This public repository is intended for inspecting the architecture and implementation. The following local assets are intentionally excluded via `.gitignore`:

- **Local databases and runtime caches** (`data/`, `.runtime/`): Scryfall card SQLite snapshots can be built locally with [`scripts/fetch-scryfall.ts`](scripts/fetch-scryfall.ts) and [`scripts/activate-card-data.ts`](scripts/activate-card-data.ts); the Forge semantic catalog can be built offline with [`scripts/build-forge-semantic-catalog.ts`](scripts/build-forge-semantic-catalog.ts).
- **Private evaluation tables and legacy bridge schemas**: A small set of gitignored files (such as `combo-feature-scores-v1.json` and internal `rule-declarations-*.ts` / `intrinsic-semantics/` transition schemas still imported by the compatibility bridge) are not published.
- **Fresh-clone build/test caveat**: Because of those gitignored local schemas and datasets, `tsc --noEmit`, `npm test`, and the live analysis pipeline cannot run on a bare clone without supplying the excluded files and local data.
- **Zero-dependency structure guard**: `npm run structure:check` uses only Node.js built-in modules and runs directly on a fresh clone to verify module ownership, architectural layering, acyclic runtime imports, and inventory sync.
