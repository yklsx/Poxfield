# Commander Brackets policy snapshot — 2026-02-09

## Snapshot identity

- Snapshot ID: `commander-brackets-2026-02-09`
- Policy version: `2026-02-09`
- Status: beta
- Effective from: 2026-02-09
- Captured for pox: 2026-09-14
- Update mode: manual only

This document is the fixed policy source used by pox. Runtime code must never fetch, refresh, or silently replace it. A new version is created only after the project owner explicitly reports an official policy update. Historical snapshots remain immutable.

## Official sources

1. [MTG Commander format and current Brackets overview](https://magic.wizards.com/en/formats/commander)
2. [Commander Brackets Beta Update — February 9, 2026](https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-february-9-2026)
3. [Commander Brackets Beta Update — October 21, 2025](https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-october-21-2025)

The February 2026 update kept the five-bracket structure, retained the October 2025 intent and turn expectations, added Farewell to the Game Changers list, and added the newly unbanned Biorhythm. Brackets are optional pregame-communication guidance, not a power probability or a universal matchmaking verdict.

## Bracket policy

| Bracket | Name | Player intent and expected pace | Game Changers | Two-card game-ending combos | Extra turns | Mass land denial |
|---|---|---|---|---|---|---|
| 1 | Exhibition | Theme or unusual construction is more important than winning; expect at least nine turns | Excluded by the current format page | Excluded | Excluded | Excluded |
| 2 | Core | Unoptimized, straightforward and social; expect at least eight turns | Excluded | Excluded | Low quantity; no intentional chaining or looping | Excluded |
| 3 | Upgraded | Strong synergy, card quality and interaction; expect at least six turns | Up to three | No intentional early game-ending combo | No intentional chaining or looping | Excluded |
| 4 | Optimized | Fast, consistent and efficient but not constrained to the cEDH metagame; expect at least four turns | Unlimited | Unrestricted | Unrestricted | Unrestricted |
| 5 | cEDH | Built and played for the cEDH metagame; games may end on any turn | Unlimited | Unrestricted | Unrestricted | Unrestricted |

Policy hits establish a minimum or eligible bracket range. They do not determine a unique recommended bracket. A unique recommendation requires the player's declared intent; when intent is absent, R-42 must set `requiresPlayerIntent: true`.

## Game Changers

This snapshot contains the October 2025 list plus the February 2026 additions Farewell and Biorhythm:

- Ad Nauseam
- Ancient Tomb
- Aura Shards
- Biorhythm
- Bolas's Citadel
- Braids, Cabal Minion
- Chrome Mox
- Coalition Victory
- Consecrated Sphinx
- Crop Rotation
- Cyclonic Rift
- Demonic Tutor
- Drannith Magistrate
- Enlightened Tutor
- Farewell
- Field of the Dead
- Fierce Guardianship
- Force of Will
- Gaea's Cradle
- Gamble
- Gifts Ungiven
- Glacial Chasm
- Grand Arbiter Augustin IV
- Grim Monolith
- Humility
- Imperial Seal
- Intuition
- Jeska's Will
- Lion's Eye Diamond
- Mana Vault
- Mishra's Workshop
- Mox Diamond
- Mystical Tutor
- Narset, Parter of Veils
- Natural Order
- Necropotence
- Notion Thief
- Opposition Agent
- Orcish Bowmasters
- Panoptic Mirror
- Rhystic Study
- Seedborn Muse
- Serra's Sanctum
- Smothering Tithe
- Survival of the Fittest
- Teferi's Protection
- Tergrid, God of Fright
- Thassa's Oracle
- The One Ring
- The Tabernacle at Pendrell Vale
- Underworld Breach
- Vampiric Tutor
- Worldly Tutor

## Manual update procedure

When the project owner reports an official change:

1. create a new dated Markdown snapshot rather than editing this historical file;
2. update the corresponding structured JSON and its Markdown SHA-256;
3. record official source URLs and effective date;
4. update the R-42 policy version and affected policy tests;
5. explicitly rerun the policy snapshot and R-42 regression gates.

No scheduled check, startup request, background refresh, automatic fallback, or “latest web version” lookup is permitted.
