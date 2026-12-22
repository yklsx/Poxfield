# Commander Brackets policy snapshot — 2026-12-14

## Snapshot identity

- Snapshot ID: `commander-brackets-2026-12-14`
- Policy version: `2026-12-14`
- Status: beta
- Effective from: `2026-12-14`
- Captured for pox: `2026-12-22`
- Update mode: manual only

This document is the fixed policy source used by pox for the December 14, 2026 Commander Brackets Beta Update. Runtime code must never fetch, refresh, or silently replace it. Historical snapshots (such as `2026-02-09`) remain immutable.

## Official sources

1. [MTG Commander format and current Brackets overview](https://magic.wizards.com/en/formats/commander)
2. [Commander Brackets Beta Update — December 14, 2026](https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-december-14-2026)
3. [Commander Banned and Restricted Announcement — December 14, 2026](https://magic.wizards.com/en/news/announcements/commander-banned-and-restricted-december-14-2026)

The December 14, 2026 update restructured and renamed the five-tier bracket system (`Exhibition`, `Battlecruiser`, `Clash`, `High-Power`, `Unlimited`), introduced the **Permanent Fast Mana** Game Changer sub-category (12 cards, explicitly exempting `Sol Ring`), banned all intentional two-card combos from Brackets 1–3 (retiring the "before turn six" exception), clarified extra turns to "max 1 standalone card / no plan to take multiple extra turns" in Brackets 1–3, restricted Mass Land Denial strictly to Bracket 5 (`Unlimited`), unbanned `Griselbrand` and `Sylvan Primordial` directly onto the Game Changers list, added 8 additional Game Changers (`Demonic Consultation`, `Displacer Kitten`, `Entomb`, `Gemstone Caverns`, `Mana Drain`, `Mox Amber`, `Mox Opal`, `Tainted Pact`), and removed 4 cards (`Biorhythm`, `Coalition Victory`, `Consecrated Sphinx`, `Panoptic Mirror`) for a 59-card Game Changers list.

## Bracket policy

| Bracket | Name | Player intent and expected pace | Game Changers | Permanent Fast Mana GC | Two-card combos | Extra turns | Mass land denial |
|---|---|---|---|---|---|---|---|
| 1 | Exhibition | Theme or unusual construction is more important than winning; expect ~9 turns | 0 (Excluded) | 0 (Excluded) | Excluded | Max 1 standalone (no plan to chain) | Excluded |
| 2 | Battlecruiser | Traditional, longer, slower incremental play; expect ~8 turns | 0 (Excluded) | 0 (Excluded) | Excluded | Max 1 standalone (no plan to chain) | Excluded |
| 3 | Clash | Tuned synergy and interaction without explosive fast mana or 2-card combos; expect ~7 turns | Up to 3 | 0 (Excluded) | Excluded | Max 1 standalone (no plan to chain) | Excluded |
| 4 | High-Power | Explosive, well-tuned high-power decks below unrestricted cEDH; expect ~5 turns | Up to 6 | Up to 3 (of the 6) | Unrestricted | Unrestricted | Excluded |
| 5 | Unlimited | Unrestricted play including cEDH and max-speed builds; games may end on any turn | Unlimited (7+) | Unlimited (4+) | Unrestricted | Unrestricted | Unrestricted |

## Permanent Fast Mana Game Changers (12)

`Sol Ring` is explicitly exempt and is not a Game Changer.

- Ancient Tomb
- Chrome Mox
- Gaea's Cradle
- Gemstone Caverns
- Grim Monolith
- Lion's Eye Diamond
- Mana Vault
- Mishra's Workshop
- Mox Amber
- Mox Diamond
- Mox Opal
- Serra's Sanctum

## Game Changers (59)

- Ad Nauseam
- Ancient Tomb
- Aura Shards
- Bolas's Citadel
- Braids, Cabal Minion
- Chrome Mox
- Crop Rotation
- Cyclonic Rift
- Demonic Consultation
- Demonic Tutor
- Displacer Kitten
- Drannith Magistrate
- Enlightened Tutor
- Entomb
- Farewell
- Field of the Dead
- Fierce Guardianship
- Force of Will
- Gaea's Cradle
- Gamble
- Gemstone Caverns
- Gifts Ungiven
- Glacial Chasm
- Grand Arbiter Augustin IV
- Grim Monolith
- Griselbrand
- Humility
- Imperial Seal
- Intuition
- Jeska's Will
- Lion's Eye Diamond
- Mana Drain
- Mana Vault
- Mishra's Workshop
- Mox Amber
- Mox Diamond
- Mox Opal
- Mystical Tutor
- Narset, Parter of Veils
- Natural Order
- Necropotence
- Notion Thief
- Opposition Agent
- Orcish Bowmasters
- Rhystic Study
- Seedborn Muse
- Serra's Sanctum
- Smothering Tithe
- Survival of the Fittest
- Sylvan Primordial
- Tainted Pact
- Teferi's Protection
- Tergrid, God of Fright
- Thassa's Oracle
- The One Ring
- The Tabernacle at Pendrell Vale
- Underworld Breach
- Vampiric Tutor
- Worldly Tutor

## Manual update procedure

When the project owner reports a future official change:

1. create a new dated Markdown snapshot rather than editing this historical file;
2. update the corresponding structured JSON and its Markdown SHA-256;
3. record official source URLs and effective date;
4. update the R-42 policy version and affected policy tests;
5. explicitly rerun the policy snapshot and R-42 regression gates.
