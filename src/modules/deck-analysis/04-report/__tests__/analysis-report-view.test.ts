import React from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import DeckCards from "@/modules/deck-management/components/DeckCards";
import DeckToolsDrawer from "@/modules/deck-management/components/DeckToolsDrawer";
import type { ResolvedCard } from "@/modules/deck-management/deck-cards";
import { runReviewEvaluationWorkflowV2 } from "../../03-review-and-evaluation";
import {
  buildValidReviewPackage,
  createModule3Fixture,
} from "../../03-review-and-evaluation/__tests__/test-fixtures";
import AnalysisReportView from "../components/AnalysisReportView";
import { REPORT_POLICY_V2, composePlayerReportV2 } from "../index";

const makeResolvedCard = (name: string, oracleId: string): ResolvedCard => ({
  name,
  oracle_id: oracleId,
  type_line: "Artifact",
  mana_cost: "{1}",
  cmc: 1,
  oracle_text: "{T}: Add {C}{C}.",
  colors: [],
  color_identity: [],
  produced_mana: ["C"],
  keywords: [],
  power: null,
  toughness: null,
  loyalty: null,
  image_small: "https://cards.scryfall.io/small/a.jpg",
  image_normal: "https://cards.scryfall.io/normal/a.jpg",
  price_usd: null,
  edhrec_rank: null,
  legal_commander: true,
  printing: {
    id: `${oracleId}-print`,
    setCode: "cmm",
    setName: "Commander Masters",
    collectorNumber: "410",
    rarity: "uncommon",
    artist: null,
    fetchedAt: "2026-10-27T00:00:00Z",
  },
});

describe("Module 4 UI: AnalysisReportView & DeckCards interactive highlight/preview linkage", () => {
  it("renders player-safe English interactive report with card preview chips and group highlight triggers, and zero internal leaks", async () => {
    const { basic, advanced } = createModule3Fixture({
      includeCombo: true,
      includeGameChanger: true,
      includeExtraTurn: true,
      includeCardScores: true,
      cardScoreValue: 7,
    });
    const reviewPackage = buildValidReviewPackage(basic, advanced);
    const { handoff: m3 } = await runReviewEvaluationWorkflowV2({ basic, advanced, reviewPackage });
    const report = composePlayerReportV2({
      basic,
      advanced,
      reviewHandoff: m3,
      policy: REPORT_POLICY_V2,
    });

    const html = renderToStaticMarkup(
      React.createElement(AnalysisReportView, {
        report,
        onHoverCard: () => {},
        onSelectCard: () => {},
        onHighlightGroup: () => {},
        onTogglePinHighlight: () => {},
        pinnedHighlightLabel: "Official Game Changers",
      }),
    );

    expect(html).toContain('data-report-version="2.3.0"');
    expect(html).toContain("data-report-card=");
    expect(html).toContain('data-highlight-group="bracket:game-changers"');
    expect(html).toContain("is-pinned-highlight");
    expect(html).toContain("Rule 0 Pre-Game Brief");
    expect(html).toContain("Official Bracket Evidence");
    expect(html).not.toContain("Bracket Evidence &amp; Levers");
    expect(html).not.toContain("Lever:");
    expect(html).toContain("Play Experience / Table Friction");
    expect(html).toContain("Hover a card name to preview it on the left");
    expect(html).not.toMatch(/[\p{Script=Han}]/u);
    expect(html).not.toContain("weightedTotal");
    expect(html).not.toContain("cardScoreBaseline10");

    // DeckToolsDrawer keeps default placeholder when report is null and renders AnalysisReportView when report is provided.
    const emptyDrawerHtml = renderToStaticMarkup(
      React.createElement(DeckToolsDrawer, {
        open: true,
        onOpenChange: () => {},
        onPinnedChange: () => {},
      }),
    );
    expect(emptyDrawerHtml).toContain("This version has not been analyzed");

    const loadedDrawerHtml = renderToStaticMarkup(
      React.createElement(DeckToolsDrawer, {
        open: true,
        onOpenChange: () => {},
        onPinnedChange: () => {},
        report,
      }),
    );
    expect(loadedDrawerHtml).toContain('data-report-version="2.3.0"');
    expect(loadedDrawerHtml).not.toContain("This version has not been analyzed");
  });

  it("highlights matching cards and dims non-matching cards in DeckCards when highlightedOracleIds is set", () => {
    const sol = makeResolvedCard("Sol Ring", "oracle-sol");
    const signet = makeResolvedCard("Arcane Signet", "oracle-signet");
    const map = { "sol ring": sol, "arcane signet": signet };
    const entries = [
      { name: "Sol Ring", quantity: 1 },
      { name: "Arcane Signet", quantity: 1 },
    ];

    const highlightedHtml = renderToStaticMarkup(
      React.createElement(DeckCards, {
        zone: "mainboard",
        groups: [{ label: "Artifact", entries, quantity: 2 }],
        map,
        view: "text",
        showSet: true,
        showMana: true,
        highlightedOracleIds: new Set(["oracle-sol"]),
        onPreview: () => {},
        onMove: () => {},
        onTags: () => {},
        onQuantity: () => {},
      }),
    );

    expect(highlightedHtml).toContain('data-oracle-id="oracle-sol"');
    expect(highlightedHtml).toContain('data-oracle-id="oracle-signet"');
    expect(highlightedHtml).toContain("is-report-highlighted");
    expect(highlightedHtml).toContain("is-report-dimmed");

    // Without highlight, neither class is emitted.
    const plainHtml = renderToStaticMarkup(
      React.createElement(DeckCards, {
        zone: "mainboard",
        groups: [{ label: "Artifact", entries, quantity: 2 }],
        map,
        view: "text",
        showSet: true,
        showMana: true,
        highlightedOracleIds: null,
        onPreview: () => {},
        onMove: () => {},
        onTags: () => {},
        onQuantity: () => {},
      }),
    );
    expect(plainHtml).not.toContain("is-report-highlighted");
    expect(plainHtml).not.toContain("is-report-dimmed");
  });
});
