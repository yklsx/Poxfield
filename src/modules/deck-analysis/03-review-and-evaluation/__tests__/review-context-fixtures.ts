import equipmentSourceFixture from "../__fixtures__/equipment-source-fixture.json";
import attachmentFixture from "../__fixtures__/attachment-draw-fixture.json";
import selectionFixture from "../__fixtures__/selection-access-fixture.json";
import modalPaymentFixture from "../../01-basic-analysis/__fixtures__/draw-modal-payment-fixture.json";
import tutorRoleSourceFixture from "../../01-basic-analysis/__fixtures__/tutor-basic-fixture.json";
import drawTriggerFixture from "../../01-basic-analysis/__fixtures__/draw-trigger-fixture.json";
import drawScalingFixture from "../../01-basic-analysis/__fixtures__/protection-fixture.json";
import interactionFixture from "../../01-basic-analysis/__fixtures__/interaction-mode-fixture.json";
import componentFixture from "../__fixtures__/component-deploy-fixture.json";
import permanentFixture from "../__fixtures__/permanent-search-fixture.json";
import singleSearchFixture from "../__fixtures__/single-search-v2-fixture.json";
import supportFixture from "../__fixtures__/route-support-fixture.json";
import tutorFixture from "../__fixtures__/tutor-access-fixture.json";
import { collectIntrinsicFacts } from "@/lib/analysis-v2/intrinsic-semantics/contracts";
import drawFixture from "../../01-basic-analysis/__fixtures__/draw-hand-fixture.json";
import { createWorkflowContentHash as hash } from "@/lib/workflow/content-hash";
import { buildResolvedDeckSnapshot } from "@/lib/workflow/nodes/i04-snapshot-build";
import {
  basicAnalysisHandoffV9Schema,
  extractBasicStageV2,
} from "../../01-basic-analysis/basic-v2";
import { buildRoleEvidence } from "../../01-basic-analysis/roles/role-evidence";
import { buildFinalLedgerV2 } from "../audit/final-ledger-v2";
import { validateOnlineReviewV2 } from "../audit/review-audit";
import { projectStaticCharacteristicsV2 } from "../../01-basic-analysis/static/static-characteristics-v2";
import { buildValidReviewPackage, createModule3Fixture, TEST_ORACLES } from "./test-fixtures";
import manaFixture from "../__fixtures__/mana-source-fixture.json";
import modalFixture from "../__fixtures__/modal-source-fixture.json";
import topLibraryFixture from "../../01-basic-analysis/__fixtures__/top-library-source-fixture.json";
import permissionFixture from "../../01-basic-analysis/__fixtures__/role-mislabel-fixture.json";

const triggerSources = {
  ...drawTriggerFixture.cases,
  "Black Market Connections": { input: modalPaymentFixture.input },
  "Sylvan Library": { input: modalPaymentFixture.input },
};
/** Synthetic offline contracts only; never semantic generation or a Gate. */
export function createReviewedContextFixture(options?: {
  withProtectionEquipment?: Array<"Lightning Greaves" | "Swiftfoot Boots">;
  withAttachmentDrawRole?: boolean;
  withSelectionRoleCards?: Array<
    | "Ponder"
    | "Opt"
    | "Mystic Speculation"
    | "Preordain"
    | "Serum Visions"
    | "Foresee"
    | "Tamiyo's Epiphany"
    | "Kozilek's Command"
  >;
  withExtraRoleCards?: Array<
    | "Eternal Witness"
    | "Trinket Mage"
    | "Spellskite"
    | "Llanowar Elves"
    | "Birds of Paradise"
    | "Chord of Calling"
    | "Birthing Pod"
  >;
  withTriggeredDrawRole?: keyof typeof triggerSources;
  withExtraTriggeredDrawRoles?: Array<keyof typeof triggerSources>;
  withScalingDrawRole?: boolean;
  withConditionalRemovalRole?: boolean;
  withComponentRole?: "Scroll Rack";
  withPermanentTutorRole?:
    "Spellseeker" | "Expedition Map" | "Artificer's Intuition" | "Survival of the Fittest";
  withResourceSources?: Array<"Island" | "Sol Ring" | "Forest">;
  withResourceCopies?: Partial<Record<"Island" | "Sol Ring" | "Forest", number>>;
  withContextRole?: boolean;
  withModalRole?: boolean;
  withFilteringRole?: boolean;
  withPermissionRole?: boolean;
  withSupportRole?: "Dispel" | "Heroic Intervention" | "Eternal Witness";
  withTutorRole?:
    | "Chord of Calling"
    | "Finale of Devastation"
    | "Demonic Tutor"
    | "Vampiric Tutor"
    | "Entomb"
    | "Worldly Tutor"
    | "Enlightened Tutor"
    | "Mystical Tutor"
    | "Sylvan Scrying"
    | "Imperial Seal"
    | "Idyllic Tutor"
    | "Solve the Equation"
    | "Steelshaper's Gift";
  withTopLibraryRole?: "Citadel" | "Planetarium";
}) {
  const fixture = createModule3Fixture({
    includeCombo: false,
    includeTutorPool: false,
    includeCardScores: false,
  });
  // The broad legacy aggregate fixture has 101 copies. This new contract
  // counterfactual explicitly rebuilds a bounded 100-card population and all
  // affected headers; it does not relabel a historical artifact.
  const excess = fixture.basic.cardFacts.reduce((sum, card) => sum + card.quantity, 0) - 100;
  fixture.basic.cardFacts.find((card) => card.oracleId === TEST_ORACLES.forest)!.quantity -= excess;
  fixture.basic.snapshot.mainboard.find(
    (card) => card.oracleId === TEST_ORACLES.forest,
  )!.quantity -= excess;
  const permanentSource =
    options?.withPermanentTutorRole === "Survival of the Fittest"
      ? tutorRoleSourceFixture.basic
      : permanentFixture;
  if (
    options?.withProtectionEquipment?.length ||
    options?.withTriggeredDrawRole ||
    options?.withScalingDrawRole ||
    options?.withConditionalRemovalRole ||
    options?.withComponentRole ||
    options?.withContextRole ||
    options?.withModalRole ||
    options?.withFilteringRole ||
    options?.withPermissionRole ||
    options?.withTopLibraryRole ||
    options?.withSupportRole ||
    options?.withTutorRole ||
    options?.withPermanentTutorRole ||
    options?.withProtectionEquipment?.length
  ) {
    // Explicit isolated consumer counterfactual using one already prepared,
    // read-only source card. Never a regenerated semantic or real-deck Gate.
    const primarySource = (options.withTutorRole &&
    ["Chord of Calling", "Finale of Devastation"].includes(options.withTutorRole)
      ? tutorRoleSourceFixture.basic
      : options.withComponentRole
        ? componentFixture
        : options.withPermanentTutorRole
          ? permanentSource
          : options.withTutorRole
            ? tutorFixture.cardFacts.some((card) => card.name === options.withTutorRole)
              ? tutorFixture
              : singleSearchFixture
            : options.withSupportRole
              ? supportFixture
              : options.withTopLibraryRole
                ? topLibraryFixture.cases[options.withTopLibraryRole].input
                : options.withPermissionRole
                  ? permissionFixture.cases["Jeska's Will"].input
                  : options.withFilteringRole
                    ? drawFixture.cases.Ponder
                    : options.withModalRole
                      ? modalFixture
                      : manaFixture.cases["Sol Ring"]) as unknown as Parameters<
      typeof buildRoleEvidence
    >[0];
    const selectedSources: Array<{
      source: Parameters<typeof buildRoleEvidence>[0];
      name: string | null;
      planUse?: boolean;
      quantity?: number;
    }> = [
      {
        source: primarySource,
        name:
          options.withComponentRole ??
          options.withPermanentTutorRole ??
          options.withTutorRole ??
          options.withSupportRole ??
          null,
      },
      ...(options.withComponentRole && options.withPermanentTutorRole
        ? [
            {
              source: permanentSource as unknown as Parameters<typeof buildRoleEvidence>[0],
              name: options.withPermanentTutorRole,
            },
          ]
        : []),
      ...((options.withComponentRole || options.withPermanentTutorRole) && options.withTutorRole
        ? [
            {
              source: (tutorFixture.cardFacts.some((card) => card.name === options.withTutorRole)
                ? tutorFixture
                : singleSearchFixture) as unknown as Parameters<typeof buildRoleEvidence>[0],
              name: options.withTutorRole,
            },
          ]
        : []),
      ...((options.withComponentRole || options.withPermanentTutorRole || options.withTutorRole) &&
      options.withSupportRole
        ? [
            {
              source: supportFixture as unknown as Parameters<typeof buildRoleEvidence>[0],
              name: options.withSupportRole,
            },
          ]
        : []),
      ...((options.withComponentRole ||
        options.withPermanentTutorRole ||
        options.withTutorRole ||
        options.withSupportRole) &&
      options.withTopLibraryRole
        ? [
            {
              source: topLibraryFixture.cases[options.withTopLibraryRole]
                .input as unknown as Parameters<typeof buildRoleEvidence>[0],
              name: null,
            },
          ]
        : []),
    ];
    selectedSources.push(
      ...(options.withResourceSources ?? []).map((name) => ({
        source: manaFixture.cases[name] as unknown as Parameters<typeof buildRoleEvidence>[0],
        name,
        quantity: options.withResourceCopies?.[name],
      })),
    );
    for (const name of options.withProtectionEquipment ?? [])
      selectedSources.push({
        source: equipmentSourceFixture as unknown as Parameters<typeof buildRoleEvidence>[0],
        name,
        planUse: false,
      });
    if (options.withAttachmentDrawRole)
      selectedSources.push({
        source: attachmentFixture as unknown as Parameters<typeof buildRoleEvidence>[0],
        name: "Skullclamp",
        planUse: false,
      });
    for (const name of options.withSelectionRoleCards ?? [])
      selectedSources.push({
        source: selectionFixture.basic as unknown as Parameters<typeof buildRoleEvidence>[0],
        name,
        planUse: false,
      });
    if (options?.withTriggeredDrawRole)
      selectedSources.push({
        source: triggerSources[options.withTriggeredDrawRole].input as unknown as Parameters<
          typeof buildRoleEvidence
        >[0],
        name: options.withTriggeredDrawRole,
        planUse: false,
      });
    for (const name of options.withExtraTriggeredDrawRoles ?? [])
      selectedSources.push({
        source: triggerSources[name].input as unknown as Parameters<typeof buildRoleEvidence>[0],
        name,
        planUse: false,
      });
    if (options?.withScalingDrawRole)
      selectedSources.push({
        source: drawScalingFixture.cases["The One Ring"].input as unknown as Parameters<
          typeof buildRoleEvidence
        >[0],
        name: "The One Ring",
        planUse: false,
      });
    if (options?.withConditionalRemovalRole)
      selectedSources.push({
        source: interactionFixture as unknown as Parameters<typeof buildRoleEvidence>[0],
        name: "Toxic Deluge",
        planUse: false,
      });
    for (const name of options.withExtraRoleCards ?? [])
      selectedSources.push({
        source: tutorRoleSourceFixture.basic as unknown as Parameters<typeof buildRoleEvidence>[0],
        name,
        planUse: false,
      });
    for (const { source, name, planUse, quantity = 1 } of selectedSources) {
      const fact = structuredClone(
        name ? source.cardFacts.find((card) => card.name === name)! : source.cardFacts[0],
      );
      fact.zone = "main";
      fact.quantity = quantity;
      if (!Number.isSafeInteger(quantity) || quantity < 1)
        throw Error("Invalid selected fixture quantity");
      const face = fact.faces[0],
        template = fixture.basic.snapshot.mainboard[0];
      if (quantity === 1 && !options.withResourceCopies) {
        fixture.basic.cardFacts.find((card) => card.oracleId === TEST_ORACLES.forest)!.quantity--;
        fixture.basic.snapshot.mainboard.find((card) => card.oracleId === TEST_ORACLES.forest)!
          .quantity--;
      } else {
        let remaining = quantity;
        for (const filler of [
          fixture.basic.cardFacts.find((card) => card.oracleId === TEST_ORACLES.forest)!,
          ...fixture.basic.cardFacts.filter(
            (card) =>
              card.zone === "main" &&
              card.oracleId !== TEST_ORACLES.forest &&
              !selectedSources.some((selected) => selected.name === card.name),
          ),
        ]) {
          const used = Math.min(remaining, Math.max(0, filler.quantity - 1));
          filler.quantity -= used;
          fixture.basic.snapshot.mainboard.find(
            (card) => card.oracleId === filler.oracleId,
          )!.quantity -= used;
          remaining -= used;
          if (!remaining) break;
        }
        if (remaining) throw Error("Not enough synthetic filler for selected resource copies");
      }
      fixture.basic.cardFacts.push(fact);
      fixture.basic.snapshot.mainboard.push({
        ...template,
        oracleId: fact.oracleId,
        name: fact.name,
        quantity,
        manaValue: fact.manaValue,
        manaCost: face.manaCost,
        typeLine: face.typeLine,
        oracleText: face.oracleText,
        colors: face.colors,
        colorIdentity: fact.colorIdentity,
        producedMana: fact.producedMana,
        faceData: fact.faces.map((face) => ({
          name: face.name,
          typeLine: face.typeLine,
          manaCost: face.manaCost,
          oracleText: face.oracleText,
          colors: face.colors,
          power: face.power,
          toughness: face.toughness,
          loyalty: face.loyalty,
        })),
      });
      const prepared = structuredClone(
        source.intrinsicCapabilities.cards.find((card) => card.oracleId === fact.oracleId)!,
      );
      fixture.basic.intrinsicCapabilities.cards.push(prepared);
      const reference = prepared.abilities[0];
      if (planUse !== false) {
        const path = fixture.advanced.initialPlan.paths[1];
        (path.keySlotOracleIds ??= []).push(fact.oracleId);
        path.evidence.push({
          oracleId: fact.oracleId,
          definitionId: reference.definitionId,
          pointer: reference.pointer + "/instructions/0",
          oracleEvidence: [face.abilityLines[0].evidence],
        });
      }
    }
  }
  const snapshot = fixture.basic.snapshot;
  fixture.basic.snapshot = structuredClone(
    buildResolvedDeckSnapshot({
      draft: {
        name: snapshot.name,
        commanders: snapshot.commanders,
        mainboard: snapshot.mainboard,
        source: snapshot.source,
        unresolvedCardNames: [],
        ambiguousCardNames: [],
      },
      validation: fixture.basic.validation,
      dataVersions: {
        ...snapshot.dataVersions,
        cardData: snapshot.cardDataVersion,
        commanderPolicy: fixture.basic.validation.policyVersion,
      },
      createdAt: snapshot.createdAt,
    }),
  );
  fixture.basic.staticCharacteristics = projectStaticCharacteristicsV2(
    fixture.basic.cardFacts,
    [],
    { snapshotHash: fixture.basic.snapshot.contentHash },
  );
  fixture.advanced.snapshotHash = fixture.basic.snapshot.contentHash;
  fixture.advanced.knownCombos.retrieval.deckSnapshotHash = fixture.basic.snapshot.contentHash;
  const supportedCards = fixture.basic.intrinsicCapabilities.cards.filter(
    (card) => card.profile.abilities.length > 0,
  );
  // Only the new synthetic tutor counterfactual needs all target facts. Its
  // empty synthetic profiles have no semantic claims, but still bind actual facts.
  if (
    options?.withTutorRole ||
    options?.withPermanentTutorRole ||
    options?.withProtectionEquipment?.length
  ) {
    const facts = new Map(
      collectIntrinsicFacts(fixture.basic.cardFacts).map((fact) => [fact.oracleId, fact]),
    );
    for (const card of fixture.basic.intrinsicCapabilities.cards) {
      if (card.profile.abilities.length === 0) card.factsHash = hash(facts.get(card.oracleId));
    }
  }
  const stage =
    options?.withProtectionEquipment?.length ||
    options?.withTriggeredDrawRole ||
    options?.withScalingDrawRole ||
    options?.withConditionalRemovalRole ||
    options?.withComponentRole ||
    options?.withContextRole ||
    options?.withModalRole ||
    options?.withFilteringRole ||
    options?.withPermissionRole ||
    options?.withTopLibraryRole ||
    options?.withSupportRole ||
    options?.withTutorRole ||
    options?.withPermanentTutorRole
      ? extractBasicStageV2(
          {
            snapshot: fixture.basic.snapshot,
            cardFacts:
              options?.withTutorRole ||
              options?.withPermanentTutorRole ||
              options?.withProtectionEquipment?.length
                ? fixture.basic.cardFacts
                : fixture.basic.cardFacts.filter((fact) =>
                    supportedCards.some((card) => card.oracleId === fact.oracleId),
                  ),
            intrinsicCapabilities: {
              ...fixture.basic.intrinsicCapabilities,
              cards:
                options?.withTutorRole ||
                options?.withPermanentTutorRole ||
                options?.withProtectionEquipment?.length
                  ? fixture.basic.intrinsicCapabilities.cards
                  : supportedCards,
            },
            semanticDependenciesBySource: {},
          },
          options?.withTopLibraryRole ? "bound-library-access" : "bound-hand-draw",
        )
      : null;
  const basis = {
    ...fixture.basic,
    ...((options?.withTutorRole ||
      options?.withPermanentTutorRole ||
      options?.withProtectionEquipment?.length) &&
    stage
      ? { staticSearchPools: stage.staticSearchPools }
      : {}),
    capabilityFeatures: stage?.capabilityFeatures ?? {
      ...fixture.basic.capabilityFeatures,
      schemaVersion: "BasicCapabilityFeatures@4",
      rolePolicyVersion: "BasicRolePolicy@4",
      roles: [],
    },
  };
  const basic = basicAnalysisHandoffV9Schema.parse({
    ...basis,
    schemaVersion: "BasicAnalysisHandoff@9",
    roleEffectiveness: buildRoleEvidence(
      basis as Parameters<typeof buildRoleEvidence>[0],
      options?.withTopLibraryRole ? { topLibraryAccess: true } : undefined,
    ),
  });
  const advanced = {
    ...fixture.advanced,
    basicHandoffHash: hash(basic),
    knownCombos: {
      ...fixture.advanced.knownCombos,
      evaluationMode: "deterministic-spellbook-v1" as const,
    },
  };
  const reviewResult = validateOnlineReviewV2(
    basic,
    advanced,
    buildValidReviewPackage(basic, advanced),
  );
  const finalLedger = buildFinalLedgerV2(advanced, reviewResult);
  return {
    schemaVersion: "ReviewedAnalysisContextInput@1",
    basic,
    advanced,
    reviewResult,
    finalLedger,
  };
}
