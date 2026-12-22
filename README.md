# pox

pox is a local-first MTG Commander (EDH) deck manager with auditable deck analysis. Players import and edit deck lists, then run an analysis against the current deck snapshot to get an assessment in which every conclusion traces back to evidence. Once an analysis succeeds, the Assistant is planned to propose changes based on that analysis, and the player decides whether to accept them.

At present, deck management is complete and the four analysis modules run end to end in a development environment. The entry point for analysis in the player UI has not been connected yet, and the Assistant has not been built. See [Implementation status](#implementation-status) for the state of each part.

This repository exists to showcase the design and implementation of the project. It does not include the local data the application needs to run, so a clone cannot be started directly and the full analysis pipeline cannot be run. See [Repository scope and known limitations](#repository-scope-and-known-limitations).

## Product components

| Component | Goal | Status |
|---|---|---|
| Deck management | Import, identify, view, edit, save and export deck lists | Complete |
| Deck analysis | Understand the deck's capabilities, mechanics and game plan, and report an explainable power estimate, bracket and evidence | Implemented; the entry point in the player UI is not connected yet |
| Assistant | Propose changes that pass constraint checks, based on the current analysis and a goal given by the player | Not complete |

The three components share one data foundation and one workflow engine, and work together in a single deck workbench. The player UI is in English.

## Analysis pipeline

An analysis is made up of four modules that run in a fixed order. In module two, the initial game plan, known combos, and synergy/mechanics branches run in parallel, followed by a deterministic-context engine discovery branch (`S-25`) that identifies multi-card engines and combo prerequisite gaps before handing off to module three:

```mermaid
flowchart TD
    D["Data<br/>foundation"] --> M1["Module 1<br/>Basic analysis"]
    M1 --> P["Module 2A<br/>Initial<br/>game plan"]
    M1 --> C["Module 2B<br/>Combos"]
    M1 --> S["Module 2C<br/>Synergy and<br/>mechanics"]
    C --> E["Module 2D<br/>Engine discovery<br/>(S-25)"]
    S --> E
    P --> M3["Module 3<br/>Review and<br/>evaluation"]
    C --> M3
    S --> M3
    E --> M3
    M3 --> M4["Module 4<br/>Report and<br/>analysis pack"]
    M4 -.-> A["Assistant<br/>(next phase)"]
```

Solid lines are implemented. The dashed line from module four to the Assistant marks the planned handoff for the next development phase.

| Module | Responsibility | Status | Entry point |
|---|---|---|---|
| 1 Basic analysis | Identifies cards, checks deck legality, and computes facts that can be confirmed directly, such as the mana curve, Convoke/self-reduction floors, color production, search pools, and role evidence (`BasicAnalysisHandoff@9`) | Implemented | [`01-basic-analysis/`](src/modules/deck-analysis/01-basic-analysis/) |
| 2 Advanced analysis | Three parallel branches — initial game plan (`S-24`, LLM), deterministic combos (`S-23`, zero online LLM), and deterministic synergy/mechanics (`S-21`, zero online LLM) — plus multi-card engine discovery (`S-25`, LLM with structured `slotGroups`) (`AdvancedAnalysisHandoff@6`) | Implemented | [`02-advanced-analysis/`](src/modules/deck-analysis/02-advanced-analysis/) |
| 3 Review and evaluation | Runs deterministic-budget batched independent rules audit (`A-31@3.6.0`), adjudicates accepted mechanisms and discovered engines (`A-32@4.5.0`), models joint feasibility (`D-14`), aggregates features (`R-40`), and evaluates heuristic power (`R-41`), official Commander Bracket rules (`R-42`, updated to the `2026-12-14` Beta policy snapshot), and evidence confidence (`R-43`) | Implemented | [`03-review-and-evaluation/`](src/modules/deck-analysis/03-review-and-evaluation/) |
| 4 Report and analysis pack | Assembles the player-facing report (`P-51`, including commander pre-curve/on-curve castability, core discovered engines, and zero-leak prose) and the machine-consumable `AssistantAnalysisPack@1` (`P-52`) locked to the exact deck snapshot | Implemented | [`04-report/`](src/modules/deck-analysis/04-report/) |
| Assistant | Reads `AssistantAnalysisPack@1` and proposes constraint-checked deck edits | Planned (next phase) | Not started |

Each module's entry point is the `workflow-v2.ts` file in its directory. All of these workflows are built on one workflow engine: the engine lives in [`src/lib/workflow/engine.ts`](src/lib/workflow/engine.ts) and uses LangGraph.js to compile node declarations into an executable directed graph. Individual nodes are implemented under [`src/lib/workflow/nodes/`](src/lib/workflow/nodes/).

## Implementation status

This table shows how far each part of the project has progressed. "Implemented" means the code has been written and has been run against a fixed set of test decks in a development environment.

| Part | Status | Details |
|---|---|---|
| Deck management | Complete | Imports deck lists from several sources, and supports editing, viewing, saving and exporting. Accepted after UI regression testing. |
| Four analysis modules | Implemented (paused for Assistant handoff) | Run end to end (`Basic@9 -> Advanced@6 -> Review V46 -> Report V37`, including `S-25` engine discovery, batched `A-31` rules audit, and the `2026-12-14` Commander Bracket policy snapshot) in a development environment and produce both the player report and `AssistantAnalysisPack@1`. |
| Analysis report UI | Implemented | The report view component [`AnalysisReportView.tsx`](src/modules/deck-analysis/04-report/components/AnalysisReportView.tsx) can display results. |
| Analysis entry point in the player UI | **Not connected** | The `Analyze deck` button on the workbench is disabled, and the Analysis tab reads "Deck analysis is not available yet". Scheduling of background analysis jobs has not been implemented either. Today an analysis can be started only through development scripts (such as [`scripts/run-phase2-full-chain.ts`](scripts/run-phase2-full-chain.ts)), not from the player UI. |
| Assistant | **Not complete (next phase)** | Module four now outputs the snapshot-locked `AssistantAnalysisPack@1` handoff (roster roles, Bracket flags, discovered engines, vulnerabilities, and adjustment levers). Next up: the Assistant tab in the workbench, goal-driven edit candidate generation, deterministic constraint validation, and confirmed apply + diff flow. |
| Production certification of live model services | **Not complete** | The pipeline has been exercised against live model services during development, but the quality, cost and failure testing required for production use has not been done. |
| Validation on a larger set of decks | **Not complete** | The power estimate has so far been checked against 13 fixed decks only. A broader check has not been carried out, so the power estimate remains an uncalibrated heuristic. |

## Design principles

- **Calculation is separated from semantic judgement.** An LLM is responsible only for semantic judgement, planning and explanation within allowed bounds. Numeric computation, weight application, policy rules and deterministic checks are performed by code.
- **Fail strictly.** The route a run takes is defined by versioned configuration. When any required node fails, the whole analysis stops immediately. It is not retried automatically, the model is not swapped, and past results are not used as a substitute.
- **Power, bracket and evidence are reported separately.** The heuristic power estimate, the official bracket and evidence confidence are three independent dimensions, and none is derived from another. Power is an uncalibrated heuristic estimate.
- **Conclusions must be traceable.** For every run, inputs, stage results, evidence and calculations are stored separately and bound to versions, so each conclusion in the report can be traced back to its evidence.
- **Players see conclusions only.** Intermediate workflow results never reach the player UI, exports or the final report.
- **Not detected does not mean absent.** An analysis states only what it actually covered. A synergy or combo that was not identified may still exist in the deck.

## Directory layout

```text
src/app/                      Next.js pages and API entry points
src/modules/                  Implementation, components and tests, organized by business module
  data-foundation/            Reads card facts and other foundation data
  deck-management/            Deck management
  deck-analysis/              The four analysis modules (01 to 04)
  workflow-and-evidence/      Shared workflow content-identity regression tests
src/lib/                      Workflow engine, node implementations and shared utilities
src/legacy/                   Compatibility implementations that have left the main path
scripts/                      Card data fetching, verification and test commands
tests/                        Deck corpus and fixed verification material
config/                       Rule and policy sources, external data usage records, implementation map
docs/modules/                 Implementation inventories for each module
```

[`config/implementation-map.json`](config/implementation-map.json) records which module each source, script and test file belongs to. After adding or moving a file, update this map and run `npm run structure:check`.

## Tech stack

- TypeScript
- Next.js 16 (App Router), React 19, Tailwind CSS 4
- Zod 4, for node contracts and data validation
- LangGraph.js, for workflow orchestration
- better-sqlite3, for local SQLite data
- IndexedDB, to store decks and UI preferences in the browser
- Vitest
- Node.js 22

## External data

Card facts come from Scryfall's bulk data and are built into a local database. Combo data is looked up for each deck list from the Commander Spellbook public API at analysis time. Neither is mirrored or redistributed in this repository, and usage is recorded in [`config/external-data/`](config/external-data/). Card images link directly to the Scryfall URL of the selected printing.

## Repository scope and known limitations

This repository is intended for reading the code. The following content is not included, with the limitations that follow:

- **Local data is not in the repository.** The `data/` directory is ignored by Git. The card database inside it can be built from Scryfall's bulk data by scripts such as [`scripts/fetch-scryfall.ts`](scripts/fetch-scryfall.ts).
- **Some offline datasets, and how they are produced, are private.** Datasets such as the card scores and the card semantic library, together with the scripts and prompts that generate them, are not part of this repository. Only the small amount of code that reads this data is kept.
- **The analysis pipeline cannot be run from this repository.** It depends on the data and tooling described above.
- **The player UI cannot start an analysis yet.** The analysis button on the workbench is disabled and the Assistant has not been built. See [Implementation status](#implementation-status).
- **Type checking and tests do not pass in full.** Some retained files reference modules that are not published, so `tsc --noEmit` and `npm test` report errors.
- **Some scripts in `package.json` cannot run.** They depend on unpublished scripts or data.

After cloning, all source code can be read directly. `npm run structure:check` depends only on Node.js built-in modules and runs without installing dependencies. It checks that the implementation map agrees with the files in the repository.
