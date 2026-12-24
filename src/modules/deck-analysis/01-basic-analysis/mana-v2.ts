import {
  MANA_COLORS,
  MANA_COLOR_BITS,
  calculateLandReadiness,
  hypergeometricAtLeast,
  type ManaColor,
} from "@/lib/tier0/mana";
import { type ResolvedDeckSnapshot, type SnapshotCard } from "@/lib/workflow/contracts";
import {
  situationalCostSchema,
  type SituationalCostProfile,
  type ConditionalFastManaWeight,
  type OpeningManaProfile,
  type DeckManaValueProfile,
  manaAnalysisV2Schema,
  type ManaAnalysisV2,
  type ManaProducerInput,
  type ManaEntryUntapperHint,
  type ManaCostReductionInput,
  type ManaBattlefieldColorFixerInput,
  type ManaEarlyDrawInput,
} from "./mana/mana-contracts";
import {
  isBounceLand,
  emptyColors,
  isFrontLand,
  isMdfcBackLand,
  computeManaCostMv,
  getEffectiveCastableCost,
  computeThreeTierManaValues,
  parseManaCostV2,
  type EntrySpeed,
  type LandEntryProfile,
  isFetchLand,
  classifyLandEntryProfile,
  type FetchableLandTarget,
  fetchableTargetsAndMask,
  landColorMask,
  detectSelfAlternativeCost,
  classifyFastManaLand,
  isTrueFastManaProducer,
  stripManaReminder,
  formatReducedManaCost,
  detectSelfCostReduction,
  convolveBonus,
} from "./mana/card-mana-classifiers";

export {
  D12_MANA_V2_MANIFEST,
  conditionalFastManaWeightSchema,
  deckManaValueProfileSchema,
  manaAnalysisV2Schema,
  openingManaProfileSchema,
  situationalCostExampleSchema,
  situationalCostSchema,
  type ConditionalFastManaWeight,
  type DeckManaValueProfile,
  type ManaAnalysisV2,
  type ManaBattlefieldColorFixerInput,
  type ManaCostReductionInput,
  type ManaEarlyDrawInput,
  type ManaEntryUntapperHint,
  type ManaProducerInput,
  type OpeningManaProfile,
  type SituationalCostProfile,
} from "./mana/mana-contracts";
export {
  classifyFastManaLand,
  computeManaCostMv,
  computeThreeTierManaValues,
  detectSelfCostReduction,
  getCurveDisplayCost,
  getEffectiveCastableCost,
  isAlwaysTappedLandCard,
  isUtilityAlwaysTappedLandCard,
  isTrueFastManaProducer,
  parseManaCostV2,
  type CastableCostInput,
  type CurveDisplayCost,
  type EffectiveCastableCost,
  type FastManaLandInfo,
  type ParsedManaPipOption,
  type ParsedManaRequirements,
  type SelfCostReductionSpec,
  type ThreeTierManaValues,
} from "./mana/card-mana-classifiers";

export function analyzeManaV2(
  snapshot: ResolvedDeckSnapshot,
  options: {
    policyVersion: string;
    model: "land-only" | "producer-aware";
    producers?: readonly ManaProducerInput[];
    costReductions?: readonly ManaCostReductionInput[];
    battlefieldColorFixers?: readonly ManaBattlefieldColorFixerInput[];
    untappers?: readonly ManaEntryUntapperHint[];
    earlyDrawEngines?: readonly ManaEarlyDrawInput[];
    effectiveSubtypesByOracle?: ReadonlyMap<string, readonly string[]>;
  },
): ManaAnalysisV2 {
  const identity = new Set(snapshot.commanders.flatMap((c) => c.colorIdentity));
  if (identity.size === 0) {
    for (const c of [...snapshot.commanders, ...snapshot.mainboard]) {
      for (const color of c.colorIdentity) identity.add(color);
    }
  }

  const allSnapshotCardsByOracle = new Map<string, SnapshotCard>(
    [...snapshot.commanders, ...snapshot.mainboard].map((c) => [c.oracleId, c]),
  );

  // Precompute aggregate colors produced by standard lands (used as fallback for copy lands like Vesuva).
  let deckLandColorsMask = 0;
  for (const card of snapshot.mainboard) {
    if (!isFrontLand(card) && !isMdfcBackLand(card)) continue;
    for (const c of card.producedMana) {
      if (MANA_COLORS.includes(c as ManaColor) && (c === "C" || identity.has(c))) {
        deckLandColorsMask |= MANA_COLOR_BITS[c as ManaColor];
      }
    }
  }

  const fetchableTargets: FetchableLandTarget[] = [];
  let wastesCount = 0;
  for (const card of snapshot.mainboard) {
    const frontLand = isFrontLand(card);
    const mdfcLand = isMdfcBackLand(card);
    if (!frontLand && !mdfcLand) continue;
    const subs =
      options.effectiveSubtypesByOracle?.get(card.oracleId) ??
      card.faceData[0]?.typeLine.split("—")[1]?.trim().split(/\s+/) ??
      [];
    const frontType = card.faceData[0]?.typeLine ?? card.typeLine.split("//")[0];
    const isBasic = /\bBasic\b/i.test(frontType);
    if (
      isBasic &&
      /\bLand\b/i.test(frontType) &&
      subs.length === 0 &&
      card.producedMana.includes("C")
    ) {
      wastesCount += card.quantity;
    }
    if (frontLand && !isFetchLand(card)) {
      fetchableTargets.push({
        oracleId: card.oracleId,
        quantity: card.quantity,
        subtypes: new Set(subs.filter(Boolean)),
        isBasic,
        colorMask: landColorMask(card, identity, deckLandColorsMask),
      });
    }
  }

  const untappers = options.untappers ?? [];
  const pipDemand = emptyColors();
  const landSources = emptyColors();
  const producerSources = emptyColors();

  type LandRecord = {
    oracleId: string;
    mask: number;
    isMdfc: boolean;
    speed: EntrySpeed;
    tappedWeight: number;
    isGate: boolean;
    isFetch: boolean;
  };
  const landPool: LandRecord[] = [];

  let frontLandCount = 0;
  let mdfcBackLandCount = 0;
  let alwaysTappedLands = 0;
  let conditionalTappedLands = 0;
  let untappedLands = 0;
  let bounceLands = 0;
  let fetchLands = 0;

  let gateTappedWeightSum = 0;
  let nonGateTappedWeightSum = 0;
  let zeroManaLandCount = 0;

  type PendingFetch = {
    oracleId: string;
    quantity: number;
    mask: number;
    targetCount: number;
    matchedOracleIds: string[];
    entryProfile: LandEntryProfile;
  };
  const pendingFetches: PendingFetch[] = [];

  for (const card of snapshot.mainboard) {
    const frontLand = isFrontLand(card);
    const mdfcLand = isMdfcBackLand(card);
    if (!frontLand && !mdfcLand) continue;

    if (frontLand) frontLandCount += card.quantity;
    else mdfcBackLandCount += card.quantity;

    if (frontLand && isBounceLand(card)) bounceLands += card.quantity;

    const fetch = frontLand && isFetchLand(card);
    const entryProfile = classifyLandEntryProfile(card);
    if (entryProfile.speed === "always-tapped") alwaysTappedLands += card.quantity;
    else if (entryProfile.speed === "conditional-tapped") conditionalTappedLands += card.quantity;
    else untappedLands += card.quantity;

    if (fetch) {
      fetchLands += card.quantity;
      const { mask, targetCount, matchedOracleIds } = fetchableTargetsAndMask(
        card,
        fetchableTargets,
        wastesCount,
      );
      pendingFetches.push({
        oracleId: card.oracleId,
        quantity: card.quantity,
        mask,
        targetCount,
        matchedOracleIds,
        entryProfile,
      });
      continue;
    }

    const mask = landColorMask(card, identity, deckLandColorsMask);
    if (mask === 0) {
      // Non-mana utility land (e.g. Maze of Ith, Dark Depths, Glacial Chasm, or Command Tower in a colorless deck):
      // produces 0 mana on its own unless enabled by a battlefield land-type fixer (Urborg / Yavimaya / Dryad).
      zeroManaLandCount += card.quantity;
      continue;
    }

    if (entryProfile.isGate) gateTappedWeightSum += entryProfile.tappedWeight * card.quantity;
    else nonGateTappedWeightSum += entryProfile.tappedWeight * card.quantity;

    for (const color of MANA_COLORS) {
      if ((mask & MANA_COLOR_BITS[color]) !== 0) landSources[color] += card.quantity;
    }
    for (let i = 0; i < card.quantity; i += 1) {
      landPool.push({
        oracleId: card.oracleId,
        mask,
        isMdfc: mdfcLand,
        speed: entryProfile.speed,
        tappedWeight: entryProfile.tappedWeight,
        isGate: entryProfile.isGate,
        isFetch: false,
      });
    }
  }

  // Compute the TRUE union of distinct fetchable target copies across all fetchlands (fixing the old Math.max bug).
  const targetQtyByOracle = new Map(fetchableTargets.map((t) => [t.oracleId, t.quantity]));
  const unionMatchedIds = new Set<string>();
  for (const f of pendingFetches) {
    for (const id of f.matchedOracleIds) unionMatchedIds.add(id);
  }
  const uniqueFetchableTargetCopies = [...unionMatchedIds].reduce(
    (sum, id) => sum + (targetQtyByOracle.get(id) ?? 0),
    0,
  );
  // Deck-wide `landSources` respects total fetchable union capacity; in early-turn `landPool` castability,
  // every fetchland with >=1 target remains live unless target supply is severely scarce (<4 unique targets).
  // Any fetchland copy with 0 valid targets (or beyond exhausted target capacity) produces ZERO mana on its own
  // and is excluded from `landPool` & `totalLandSources` (only revived if a battlefield fixer like Urborg/Yavimaya is online).
  let remainingSourceCap = uniqueFetchableTargetCopies;
  let remainingPoolCap =
    uniqueFetchableTargetCopies >= 4 ? Number.POSITIVE_INFINITY : uniqueFetchableTargetCopies;
  for (const f of pendingFetches) {
    const sourceCopies =
      f.mask === 0 ? 0 : Math.min(f.quantity, Math.min(f.targetCount, remainingSourceCap));
    remainingSourceCap = Math.max(0, remainingSourceCap - sourceCopies);
    if (sourceCopies > 0) {
      for (const color of MANA_COLORS) {
        if ((f.mask & MANA_COLOR_BITS[color]) !== 0) landSources[color] += sourceCopies;
      }
    }
    const poolCopies =
      f.mask === 0 ? 0 : Math.min(f.quantity, Math.min(f.targetCount, remainingPoolCap));
    if (Number.isFinite(remainingPoolCap))
      remainingPoolCap = Math.max(0, remainingPoolCap - poolCopies);
    if (poolCopies > 0) {
      if (f.entryProfile.isGate) gateTappedWeightSum += f.entryProfile.tappedWeight * poolCopies;
      else nonGateTappedWeightSum += f.entryProfile.tappedWeight * poolCopies;
      for (let i = 0; i < poolCopies; i += 1) {
        landPool.push({
          oracleId: f.oracleId,
          mask: f.mask,
          isMdfc: false,
          speed: f.entryProfile.speed,
          tappedWeight: f.entryProfile.tappedWeight,
          isGate: f.entryProfile.isGate,
          isFetch: true,
        });
      }
    }
    const deadCopies = f.quantity - poolCopies;
    if (deadCopies > 0) zeroManaLandCount += deadCopies;
  }

  const totalLandSources = landPool.length;
  const spells = [...snapshot.commanders, ...snapshot.mainboard.filter((c) => !isFrontLand(c))];
  const minInstantOrSorceryMv = spells.reduce((minMv, sp) => {
    const frontType = sp.faceData[0]?.typeLine ?? sp.typeLine.split("//")[0];
    if (!/\b(?:Instant|Sorcery)\b/.test(frontType)) return minMv;
    const spCost = sp.faceData[0]?.manaCost ?? sp.manaCost ?? "";
    if (/\{X\}/i.test(spCost)) return minMv;
    const mv = sp.layout === "split" ? getEffectiveCastableCost(sp).manaValue : sp.manaValue;
    return mv >= 1 ? Math.min(minMv, mv) : minMv;
  }, Number.POSITIVE_INFINITY);
  const castContext = Number.isFinite(minInstantOrSorceryMv)
    ? { minInstantOrSorceryMv }
    : undefined;

  for (const spell of spells) {
    const rawFaces = spell.faceData ?? [];
    if (spell.layout === "split" && rawFaces.length >= 2) {
      // Split / Room dual-door pipDemand (B2-a): cheapest from-hand castable door counts at 1.0x,
      // secondary from-hand castable door(s) (excluding graveyard-only Aftermath) count at 0.5x.
      const castableFaces = rawFaces
        .map((face, idx) => ({ face, idx, mv: computeManaCostMv(face.manaCost) }))
        .filter(
          ({ face, idx }) =>
            Boolean(face.manaCost) && !(idx > 0 && /^\s*Aftermath\b/i.test(face.oracleText ?? "")),
        )
        .sort((a, b) => a.mv - b.mv || a.idx - b.idx);
      if (castableFaces.length > 0) {
        for (let i = 0; i < castableFaces.length; i += 1) {
          const weight = i === 0 ? 1.0 : 0.5;
          const parsed = parseManaCostV2(castableFaces[i].face.manaCost);
          for (const color of MANA_COLORS)
            pipDemand[color] += parsed.demand[color] * spell.quantity * weight;
        }
        continue;
      }
    }
    const effective = getEffectiveCastableCost(spell, castContext);
    const cost = effective.manaCost ?? spell.faceData[0]?.manaCost ?? spell.manaCost;
    const parsed = parseManaCostV2(cost);
    for (const color of MANA_COLORS) pipDemand[color] += parsed.demand[color] * spell.quantity;
  }

  const producers = options.producers ?? [];
  const costReductions = options.costReductions ?? [];
  const battlefieldColorFixers = options.battlefieldColorFixers ?? [];
  const earlyDrawEngines = options.earlyDrawEngines ?? [];

  let nonlandProducers = 0;
  for (const producer of producers) {
    const rawCard = allSnapshotCardsByOracle.get(producer.oracleId);
    const isLandProducer = Boolean(rawCard && isFrontLand(rawCard));
    if (isLandProducer) continue;
    if (producer.zone === "main") {
      nonlandProducers += producer.quantity;
    }
    for (const c of producer.producedColors) producerSources[c] += producer.quantity;
  }

  const librarySize = snapshot.mainboard.reduce((sum, c) => sum + c.quantity, 0);
  const landDrops = Array.from({ length: 5 }, (_, idx) => {
    const turn = idx + 1;
    return {
      turn,
      probability: hypergeometricAtLeast(librarySize, totalLandSources, 7 + turn, turn),
    };
  });

  // Resolve untapper metadata (quantity, zone, MV) from snapshot so 1-of untappers like Spelunking / Gond Gate
  // discount tapped-land share probabilistically rather than wiping out all tapped lands across the deck.
  const resolvedUntappers = untappers.map((u) => {
    const card = allSnapshotCardsByOracle.get(u.oracleId);
    return {
      oracleId: u.oracleId,
      selectorKind: u.selectorKind,
      quantity: card?.quantity ?? 1,
      zone: card?.zone ?? "main",
      manaValue: card ? (isFrontLand(card) ? 0 : Math.ceil(card.manaValue)) : 0,
    };
  });

  const effectiveTappedShareAtTurn = (
    turn: number,
    pop: number,
    excludeOracleId: string,
  ): number => {
    if (totalLandSources <= 0) return 0;
    let missAll = 1;
    let missGate = 1;
    for (const u of resolvedUntappers) {
      if (u.oracleId === excludeOracleId) continue;
      if (u.manaValue > turn) continue;
      const drawWindow = Math.min(pop, 6 + turn);
      const drawProb =
        u.zone === "command" ? 1 : hypergeometricAtLeast(pop, u.quantity, drawWindow, 1);
      const castProb =
        u.manaValue === 0
          ? 1
          : hypergeometricAtLeast(pop, totalLandSources, drawWindow, u.manaValue);
      const pActive = Math.min(1, drawProb * castProb);
      if (u.selectorKind === "land") {
        missAll *= 1 - pActive;
        missGate *= 1 - pActive;
      } else if (u.selectorKind === "gate") {
        missGate *= 1 - pActive;
      }
    }
    const weightedTapped = nonGateTappedWeightSum * missAll + gateTappedWeightSum * missGate;
    return Math.min(1, Math.max(0, weightedTapped / totalLandSources));
  };

  // Pre-evaluate commanders first so commander-controlled free spells (Fierce Guardianship, Deflecting Swat)
  // can use exact commander castability timelines.
  const commanderTimelinesByOracle = new Map<
    string,
    { targetTurn: number; landOnly: number[]; tappedAdj: number[]; prodAware: number[] }
  >();
  const minCommanderTargetTurn = snapshot.commanders.reduce(
    (minT, c) => Math.min(minT, Math.max(1, Math.ceil(c.manaValue))),
    Number.POSITIVE_INFINITY,
  );
  const safeMinCmdTurn = Number.isFinite(minCommanderTargetTurn) ? minCommanderTargetTurn : 3;

  // Precompute mainboard color pools & creature pools for self-controlled alternative casting costs.
  const mainboardColorCounts = emptyColors();
  for (const c of snapshot.mainboard) {
    for (const col of c.colors) {
      if (MANA_COLORS.includes(col as ManaColor))
        mainboardColorCounts[col as ManaColor] += c.quantity;
    }
  }
  const nontokenCreatures = [...snapshot.commanders, ...snapshot.mainboard].filter((c) => {
    const frontType = c.faceData[0]?.typeLine ?? c.typeLine.split("//")[0];
    return /\bCreature\b/.test(frontType);
  });

  // Precompute fast-mana lands and deck-composition caps for multi-turn commander castability & realistic situational costs.
  const fastManaLandSpecs: Array<{
    oracleId: string;
    quantity: number;
    extraManaBonus: number;
    pregame: boolean;
    oneShot: boolean;
  }> = [];
  const deckBasicLandTypes = new Set<string>();
  let hasEveryBasicLandTypeGrant = false;
  let deckArtifactCopies = 0;
  let deckInstantSorceryCopies = 0;
  let deckCreatureCopies = 0;
  let deckNonlandCopies = 0;
  const FIVE_BASICS = new Set(["Plains", "Island", "Swamp", "Mountain", "Forest"]);
  for (const c of [...snapshot.commanders, ...snapshot.mainboard]) {
    const frontType = c.faceData[0]?.typeLine ?? c.typeLine.split("//")[0];
    const fullTxt = c.faceData.map((f) => f.oracleText ?? "").join("\n") || c.oracleText || "";
    if (/\bevery\s+basic\s+land\s+type\b|\ball\s+basic\s+land\s+types\b/i.test(fullTxt)) {
      hasEveryBasicLandTypeGrant = true;
    }
    if (isFrontLand(c)) {
      const subs =
        options.effectiveSubtypesByOracle?.get(c.oracleId) ??
        frontType.split("—")[1]?.trim().split(/\s+/) ??
        [];
      for (const s of subs) {
        if (FIVE_BASICS.has(s)) deckBasicLandTypes.add(s);
      }
      if (c.zone === "main") {
        const fml = classifyFastManaLand(c);
        if (fml) {
          fastManaLandSpecs.push({
            oracleId: c.oracleId,
            quantity: c.quantity,
            extraManaBonus: fml.extraManaBonus,
            pregame: fml.kind === "pregame-acceleration",
            oneShot: fml.oneShotSacrifice,
          });
        }
      }
    } else {
      deckNonlandCopies += c.quantity;
      if (/\bArtifact\b/.test(frontType)) deckArtifactCopies += c.quantity;
      if (/\b(?:Instant|Sorcery)\b/.test(frontType)) deckInstantSorceryCopies += c.quantity;
      if (/\bCreature\b/.test(frontType)) deckCreatureCopies += c.quantity;
    }
  }
  const maxDeckBasicLandTypes = hasEveryBasicLandTypeGrant
    ? 5
    : Math.min(5, Math.max(1, deckBasicLandTypes.size));

  // Per-invocation pure memoization for `calculateLandReadiness` (0.0000 numerical drift).
  // `calculateLandReadiness` depends only on (populationSize, drawCount, multiset(landMasks), manaValue, multiset(pipRequirements)).
  const maskMultisetKey = (masks: readonly number[]): string => {
    const counts = new Map<number, number>();
    for (let i = 0; i < masks.length; i += 1) {
      const m = masks[i];
      counts.set(m, (counts.get(m) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([m, c]) => `${m}:${c}`)
      .join(",");
  };
  const baseLandMasks = landPool.map((l) => l.mask);
  const baseLandMaskKey = maskMultisetKey(baseLandMasks);
  const landReadinessMemo = new Map<string, number>();
  const memoizedLandReadiness = (
    populationSize: number,
    drawCount: number,
    landMasks: readonly number[],
    landMasksKey: string,
    manaValue: number,
    pipRequirements: readonly number[],
  ): number => {
    const sortedPips =
      pipRequirements.length <= 1 ? pipRequirements : [...pipRequirements].sort((a, b) => a - b);
    const key = `${populationSize}|${drawCount}|${landMasksKey}|${manaValue}|${sortedPips.join(",")}`;
    const hit = landReadinessMemo.get(key);
    if (hit !== undefined) return hit;
    const val = calculateLandReadiness({
      populationSize,
      drawCount,
      landMasks: [...landMasks],
      manaValue,
      pipRequirements: [...pipRequirements],
    });
    landReadinessMemo.set(key, val);
    return val;
  };

  const evaluateCard = (card: SnapshotCard) => {
    const isCommander = card.zone === "command";
    const isMdfc = isMdfcBackLand(card);
    const effectiveCast = getEffectiveCastableCost(card, castContext);
    const castableMv = effectiveCast.manaValue;
    const printedTargetTurn = Math.max(1, Math.ceil(castableMv));
    const cost = effectiveCast.manaCost ?? card.faceData[0]?.manaCost ?? card.manaCost;
    const { pipOptions } = parseManaCostV2(cost);
    const minDelta = pipOptions.reduce((m, o) => Math.min(m, o.manaValueDelta), 0);
    const earliestNormalTurn = Math.max(1, Math.ceil(castableMv + minDelta));

    const altMode = isCommander ? null : detectSelfAlternativeCost(card, safeMinCmdTurn);
    const targetTurn = altMode
      ? Math.min(printedTargetTurn, altMode.targetTurn)
      : printedTargetTurn;
    const earliestPlayableTurn = altMode
      ? Math.min(earliestNormalTurn, altMode.targetTurn)
      : earliestNormalTurn;

    // Exclude one copy of an MDFC card from usable lands when evaluating casting that same card.
    let removedSelfMdfc = false;
    const usableLands = isMdfc
      ? landPool.filter((l) => {
          if (!removedSelfMdfc && l.oracleId === card.oracleId) {
            removedSelfMdfc = true;
            return false;
          }
          return true;
        })
      : landPool;
    const usableMasks = isMdfc ? usableLands.map((l) => l.mask) : baseLandMasks;
    const usableMaskKey = isMdfc ? maskMultisetKey(usableMasks) : baseLandMaskKey;
    const pop = Math.max(0, librarySize - (isCommander ? 0 : 1));
    const countMatchingLands = (bitmask: number) =>
      usableMasks.reduce((cnt, m) => cnt + ((m & bitmask) !== 0 ? 1 : 0), 0);

    const evalBestPips = (
      drawCount: number,
      turnBudget: number,
      tappedPenaltyMana = 0,
      producerAid?: {
        reliableProdMasks: number[];
        extraGenericMana: number;
        genericDiscount: number;
        landMaskOverlay?: number;
      },
    ) => {
      const effectiveLandMasks = producerAid?.landMaskOverlay
        ? [
            ...usableMasks.map((m) => m | producerAid.landMaskOverlay!),
            ...Array.from({ length: zeroManaLandCount }, () => producerAid.landMaskOverlay!),
          ]
        : usableMasks;
      const effectiveLandMaskKey = producerAid?.landMaskOverlay
        ? maskMultisetKey(effectiveLandMasks)
        : usableMaskKey;
      let best = 0;
      for (const opt of pipOptions) {
        const baseOptMv = Math.max(0, castableMv + opt.manaValueDelta);
        if (Math.ceil(baseOptMv) > turnBudget && !producerAid) continue;

        const reqs = [...opt.pips];
        let remainingMv = baseOptMv + tappedPenaltyMana;

        if (producerAid) {
          const genericFloor = reqs.length;
          if (producerAid.genericDiscount > 0) {
            remainingMv = Math.max(genericFloor, remainingMv - producerAid.genericDiscount);
          }

          let genericExtraUsed = 0;
          for (const prodMask of producerAid.reliableProdMasks) {
            if (remainingMv <= 0) break;
            let bestIdx = -1;
            let rarestCount = Number.POSITIVE_INFINITY;
            for (let i = 0; i < reqs.length; i += 1) {
              if ((reqs[i] & prodMask) !== 0) {
                const supply = countMatchingLands(reqs[i]);
                if (supply < rarestCount) {
                  rarestCount = supply;
                  bestIdx = i;
                }
              }
            }
            if (bestIdx >= 0) {
              reqs.splice(bestIdx, 1);
              remainingMv = Math.max(reqs.length, remainingMv - 1);
            } else if (remainingMv > reqs.length) {
              remainingMv = Math.max(reqs.length, remainingMv - 1);
              genericExtraUsed += 1;
            }
          }
          if (producerAid.extraGenericMana > genericExtraUsed && remainingMv > reqs.length) {
            remainingMv = Math.max(
              reqs.length,
              remainingMv - (producerAid.extraGenericMana - genericExtraUsed),
            );
          }
          if (Math.ceil(remainingMv) > turnBudget) continue;
        }

        const p = memoizedLandReadiness(
          pop,
          Math.min(pop, drawCount),
          effectiveLandMasks,
          effectiveLandMaskKey,
          remainingMv,
          reqs,
        );
        if (p > best) best = p;
      }
      return Math.min(1, best);
    };

    const evalWithTappedBlend = (
      drawCount: number,
      turn: number,
      effTappedShare: number,
      producerAid?: {
        reliableProdMasks: number[];
        extraGenericMana: number;
        genericDiscount: number;
        landMaskOverlay?: number;
      },
    ) => {
      const untappedProb = evalBestPips(drawCount, turn, 0, producerAid);
      if (effTappedShare <= 0 || castableMv === 0) return untappedProb;
      const delayedProb = evalBestPips(drawCount, turn, 1, producerAid);
      return Math.min(
        untappedProb,
        (1 - effTappedShare) * untappedProb + effTappedShare * delayedProb,
      );
    };

    const evalSelfAlternativeProb = (
      turn: number,
      drawCount: number,
      mode: "landOnly" | "tappedAdj" | "prodAware",
    ): number => {
      if (!altMode || turn < altMode.targetTurn) return 0;
      if (altMode.kind === "pitch-cards") {
        const selfHasColor = card.colors.includes(altMode.color) ? 1 : 0;
        const pool = Math.max(0, mainboardColorCounts[altMode.color] - selfHasColor);
        return hypergeometricAtLeast(pop, pool, Math.min(pop, drawCount), altMode.count);
      }
      if (altMode.kind === "commander-controlled") {
        let missAllCmds = 1;
        for (const cmd of commanderTimelinesByOracle.values()) {
          const arr =
            mode === "landOnly"
              ? cmd.landOnly
              : mode === "tappedAdj"
                ? cmd.tappedAdj
                : cmd.prodAware;
          const p = arr[Math.min(turn, arr.length - 1)] ?? 0;
          missAllCmds *= 1 - p;
        }
        return 1 - missAllCmds;
      }
      if (altMode.kind === "sacrifice-creature") {
        let missAll = 1;
        for (const cr of nontokenCreatures) {
          if (cr.oracleId === card.oracleId) continue;
          if (altMode.color && !cr.colors.includes(altMode.color)) continue;
          const crMv = Math.ceil(cr.manaValue);
          if (crMv > turn) continue;
          const pDraw =
            cr.zone === "command"
              ? 1
              : hypergeometricAtLeast(pop, cr.quantity, Math.min(pop, drawCount), 1);
          const pCast =
            crMv === 0
              ? 1
              : hypergeometricAtLeast(pop, totalLandSources, Math.min(pop, drawCount), crMv);
          missAll *= 1 - Math.min(1, pDraw * pCast);
        }
        return 1 - missAll;
      }
      return 0;
    };

    const timelineLength = Math.max(11, Math.min(20, printedTargetTurn + 3));

    const landOnlyTimeline = Array.from({ length: timelineLength }, (_, turn) => {
      if (turn < earliestPlayableTurn) return 0;
      const drawCount = (isCommander ? 7 : 6) + turn;
      const normalProb = turn < earliestNormalTurn ? 0 : evalBestPips(drawCount, turn, 0);
      const altProb = evalSelfAlternativeProb(turn, drawCount, "landOnly");
      return Math.max(normalProb, altProb);
    });

    const tappedAdjustedTimeline = Array.from({ length: timelineLength }, (_, turn) => {
      if (turn < earliestPlayableTurn) return 0;
      const drawCount = (isCommander ? 7 : 6) + turn;
      const effTap = effectiveTappedShareAtTurn(turn, pop, card.oracleId);
      const normalProb =
        turn < earliestNormalTurn ? 0 : evalWithTappedBlend(drawCount, turn, effTap);
      const altProb = evalSelfAlternativeProb(turn, drawCount, "tappedAdj");
      return Math.min(landOnlyTimeline[turn], Math.max(normalProb, altProb));
    });

    const hasAnyAcceleration =
      producers.length > 0 || fastManaLandSpecs.length > 0 || costReductions.length > 0;
    const producerAwareTimeline = Array.from({ length: timelineLength }, (_, turn) => {
      if (turn < 1) return 0;
      const base = tappedAdjustedTimeline[turn];
      if (
        turn < earliestPlayableTurn &&
        (!hasAnyAcceleration || options.model !== "producer-aware")
      ) {
        return base;
      }
      if (
        options.model !== "producer-aware" ||
        (!hasAnyAcceleration &&
          battlefieldColorFixers.length === 0 &&
          earlyDrawEngines.length === 0 &&
          !altMode) ||
        (castableMv === 0 && !altMode)
      ) {
        return base;
      }

      const baseDrawCount = (isCommander ? 7 : 6) + turn;

      // 1. Expected extra cards drawn strictly before `turn` from dynamically turn-gated draw sources
      //    (no hardcoded MV cutoff; readyTurn < turn enforces causality, with same-turn ramp contention discount).
      const rampContentionFactorAtTurn = (t0: number): number => {
        if (t0 < 1 || producers.length === 0) return 1;
        let missSameTurnRamp = 1;
        const w = Math.min(pop, 6 + t0);
        for (const producer of producers) {
          if (producer.oracleId === card.oracleId) continue;
          const pMv = Math.ceil(producer.manaValue);
          if (pMv !== t0) continue;
          const pDraw =
            producer.zone === "command" ? 1 : hypergeometricAtLeast(pop, producer.quantity, w, 1);
          const pCast = hypergeometricAtLeast(pop, totalLandSources, w, t0);
          missSameTurnRamp *= 1 - Math.min(1, pDraw * pCast);
        }
        const pRampOnT0 = 1 - missSameTurnRamp;
        return 1 - 0.5 * pRampOnT0;
      };

      let expectedExtraDraws = 0;
      for (const eng of earlyDrawEngines) {
        if (
          eng.oracleId === card.oracleId ||
          eng.consumesLandOption ||
          (eng.activationMana !== undefined && eng.zone === "command")
        )
          continue;
        const readyTurn = Math.max(1, Math.ceil(eng.readyTurn ?? eng.manaValue));
        if (readyTurn >= turn) continue;
        const drawWindow = Math.min(pop, 6 + readyTurn);
        const drawProb =
          eng.zone === "command" ? 1 : hypergeometricAtLeast(pop, eng.quantity, drawWindow, 1);
        const manaRequired = eng.activationMana ?? readyTurn;
        const castProb =
          manaRequired === 0
            ? 1
            : hypergeometricAtLeast(pop, totalLandSources, drawWindow, manaRequired);
        const pActive = Math.min(1, drawProb * castProb);
        const contentionFactor = rampContentionFactorAtTurn(readyTurn);
        const extraCards = eng.repeatable
          ? Math.min(2.5, 0.65 * (turn - readyTurn))
          : (eng.expectedOneShotCards ?? 1) >= 2
            ? 1.0
            : 0.6;
        expectedExtraDraws += pActive * contentionFactor * extraCards;
      }
      expectedExtraDraws = Math.min(3.5, expectedExtraDraws);
      const drawLow = Math.min(pop, baseDrawCount + Math.floor(expectedExtraDraws));
      const drawHigh = Math.min(pop, baseDrawCount + Math.ceil(expectedExtraDraws));
      const drawFrac = expectedExtraDraws - Math.floor(expectedExtraDraws);

      // 2. Discrete Poisson-Binomial distribution over extra mana bonus k in {0..10}.
      let bonusDist: number[] = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      const coloredCandidates: Array<{ pReady: number; mask: number }> = [];

      // 2a. Fast Mana Lands (Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop, Gemstone Caverns).
      for (const fml of fastManaLandSpecs) {
        if (fml.oracleId === card.oracleId) continue;
        const drawWindow = fml.pregame
          ? 7
          : Math.min(pop, 6 + turn + Math.round(expectedExtraDraws * 0.5));
        const pDraw = hypergeometricAtLeast(pop, fml.quantity, drawWindow, 1);
        const reliability = fml.pregame ? 0.75 : fml.oneShot ? 0.75 : 0.92;
        const pReady = Math.min(0.98, pDraw * reliability);
        if (pReady > 0.005) {
          bonusDist = convolveBonus(bonusDist, pReady, Math.max(1, Math.round(fml.extraManaBonus)));
        }
      }

      // Compute expected early fast mana available on `turn` to model chaining into 2–3 MV rituals on T1–T2.
      let expectedEarlyBonus = 0;
      for (const fml of fastManaLandSpecs) {
        const w = fml.pregame ? 7 : Math.min(pop, 6 + turn);
        expectedEarlyBonus += hypergeometricAtLeast(pop, fml.quantity, w, 1) * fml.extraManaBonus;
      }
      for (const producer of producers) {
        if (producer.oracleId === card.oracleId) continue;
        const mvInt = Math.max(0, Math.ceil(producer.manaValue));
        if (
          mvInt <= turn &&
          (mvInt === 0 || producer.netManaAmount > mvInt) &&
          (!producer.isCreature || producer.hasHaste || producer.consumesSource)
        ) {
          const w = Math.min(pop, 6 + turn);
          const pDraw =
            producer.zone === "command" ? 1 : hypergeometricAtLeast(pop, producer.quantity, w, 1);
          const net = mvInt === 0 ? producer.netManaAmount : producer.netManaAmount - mvInt;
          expectedEarlyBonus += pDraw * Math.max(0, net) * 0.7;
        }
      }

      for (const producer of producers) {
        if (producer.oracleId === card.oracleId) continue;
        const mvInt = Math.max(0, Math.ceil(producer.manaValue));
        const isZeroMvInstant =
          producer.manaValue === 0 && (!producer.isCreature || producer.hasHaste);
        let contrib = 0;
        let evalWindowTurn = mvInt;
        let chainDiscount = 1;

        if (isZeroMvInstant) {
          if (turn < 1) continue;
          contrib = producer.consumesSource
            ? Math.max(1, Math.round(producer.netManaAmount * 0.75))
            : producer.netManaAmount;
          evalWindowTurn = turn;
        } else if (producer.isCreature && !producer.hasHaste && !producer.consumesSource) {
          // Summoning-sick mana dork: cast on turn mvInt, produces mana starting turn mvInt + 1.
          if (mvInt + 1 > turn) continue;
          contrib = producer.netManaAmount;
          evalWindowTurn = mvInt;
        } else if (producer.consumesSource) {
          // One-shot ritual (Dark Ritual, Rite of Flame, Seething Song, Jeska's Will, Tinder Wall): usable same turn when net > mv!
          const netGain = producer.netManaAmount - mvInt;
          if (netGain <= 0) continue;
          if (mvInt <= turn) {
            contrib = Math.max(1, Math.round(netGain * (turn === mvInt ? 0.9 : 0.75)));
            evalWindowTurn = turn;
          } else if (expectedEarlyBonus >= 0.4 && mvInt <= turn + Math.ceil(expectedEarlyBonus)) {
            // Turbo chaining (e.g. Ancient Tomb / Mana Vault / Rite of Flame enabling Seething Song on T1/T2).
            contrib = Math.max(1, Math.round(netGain * 0.75));
            evalWindowTurn = turn;
            chainDiscount = Math.min(0.65, expectedEarlyBonus / (mvInt - turn + 1));
          } else {
            continue;
          }
        } else if (mvInt <= turn && producer.netManaAmount > mvInt) {
          // Positive-net fast permanent on the exact turn it's cast (e.g. Sol Ring MV 1 -> net +1, Mana Vault MV 1 -> net +2 same turn;
          // or from turn mvInt + 1 onward gives full netManaAmount).
          contrib = mvInt === turn ? producer.netManaAmount - mvInt : producer.netManaAmount;
          evalWindowTurn = mvInt === turn ? turn : mvInt;
        } else if (
          mvInt > turn &&
          producer.netManaAmount > mvInt &&
          expectedEarlyBonus >= 0.5 &&
          mvInt <= turn + Math.ceil(expectedEarlyBonus)
        ) {
          // Turbo fast-mana chain into higher-MV positive-net burst (e.g. Grim Monolith / Treasonous Ogre / _____ Goblin on T2).
          contrib = Math.max(1, producer.netManaAmount - mvInt);
          evalWindowTurn = turn;
          chainDiscount = Math.min(0.55, expectedEarlyBonus / (mvInt - turn + 1));
        } else {
          // Regular rock / ramp spell: cast on turn mvInt, provides extra mana from turn mvInt + 1 onward.
          if (mvInt >= turn) continue;
          contrib = producer.netManaAmount;
          evalWindowTurn = mvInt;
        }

        const drawWindow = Math.min(pop, 6 + evalWindowTurn + Math.round(expectedExtraDraws * 0.5));
        const drawProb =
          producer.zone === "command"
            ? 1
            : hypergeometricAtLeast(pop, producer.quantity, drawWindow, 1);
        const landsNeededForProducer = chainDiscount < 1 ? Math.max(1, turn) : mvInt;
        const castableProb =
          landsNeededForProducer === 0
            ? 1
            : hypergeometricAtLeast(pop, totalLandSources, drawWindow, landsNeededForProducer);
        const pReady = Math.min(1, drawProb * castableProb * chainDiscount);
        if (pReady <= 0) continue;

        bonusDist = convolveBonus(bonusDist, pReady, contrib);

        let mask = 0;
        for (const c of producer.producedColors) {
          if (c !== "C" && identity.has(c)) mask |= MANA_COLOR_BITS[c];
        }
        if (mask !== 0) {
          coloredCandidates.push({ pReady, mask });
        }
      }

      // 3. Matching cost reductions convolved into expected generic discount (0..3).
      let discountDist: number[] = [1, 0, 0, 0];
      for (const red of costReductions) {
        if (red.oracleId === card.oracleId || !red.matchingOracleIds.includes(card.oracleId))
          continue;
        const readyTurn = Math.max(1, Math.ceil(red.manaValue));
        if (readyTurn >= turn) continue;
        const drawWindow = Math.min(pop, 6 + readyTurn);
        const drawProb = hypergeometricAtLeast(pop, red.quantity, drawWindow, 1);
        const castableProb = hypergeometricAtLeast(pop, totalLandSources, drawWindow, readyTurn);
        const pReady = Math.min(1, drawProb * castableProb);
        discountDist = convolveBonus(discountDist, pReady, red.genericAmount);
      }
      const expectedDiscount = Math.min(
        3,
        Math.round(discountDist[1] + 2 * discountDist[2] + 3 * discountDist[3]),
      );

      // 4. Battlefield color fixers (Dryad of the Ilysian Grove, Prismatic Omen, Urborg, Yavimaya).
      let missFixer = 1;
      let fixerMask = 0;
      for (const fixer of battlefieldColorFixers) {
        if (fixer.oracleId === card.oracleId) continue;
        const readyTurn = Math.max(1, Math.ceil(fixer.manaValue));
        if (readyTurn >= turn) continue;
        const drawWindow = Math.min(pop, 6 + readyTurn);
        const drawProb = hypergeometricAtLeast(pop, fixer.quantity, drawWindow, 1);
        const castableProb = hypergeometricAtLeast(pop, totalLandSources, drawWindow, readyTurn);
        missFixer *= 1 - Math.min(1, drawProb * castableProb);
        for (const c of fixer.grantedColors) {
          if (c === "C" || identity.has(c)) fixerMask |= MANA_COLOR_BITS[c];
        }
      }
      const pFixer = 1 - missFixer;

      // Filter colored producers FIRST, then sort by pReady descending.
      const sortedColoredMasks = coloredCandidates
        .sort((a, b) => b.pReady - a.pReady)
        .map((c) => c.mask);

      const effTap = effectiveTappedShareAtTurn(turn, pop, card.oracleId);

      const evalDrawInterpolated = (producerAid?: {
        reliableProdMasks: number[];
        extraGenericMana: number;
        genericDiscount: number;
        landMaskOverlay?: number;
      }) => {
        const pLow = evalWithTappedBlend(drawLow, turn, effTap, producerAid);
        if (drawHigh === drawLow || drawFrac <= 0) return pLow;
        const pHigh = evalWithTappedBlend(drawHigh, turn, effTap, producerAid);
        return pLow + drawFrac * (pHigh - pLow);
      };

      // Weighted expectation over discrete bonus k = 0..10 (with tapped-land penalty preserved!).
      const hasBonusMass = bonusDist.slice(1).some((w) => w > 1e-6);
      let normalProb = 0;
      if (turn >= earliestNormalTurn || hasBonusMass || expectedDiscount > 0) {
        for (let k = 0; k < bonusDist.length; k += 1) {
          const weight = bonusDist[k];
          if (weight <= 1e-6) continue;
          const aidBase =
            k === 0 && expectedDiscount === 0
              ? undefined
              : {
                  reliableProdMasks: sortedColoredMasks.slice(0, k),
                  extraGenericMana: k,
                  genericDiscount: expectedDiscount,
                };
          const pNoFix = evalDrawInterpolated(aidBase);
          if (pFixer > 0.01 && fixerMask !== 0) {
            const pWithFix = evalDrawInterpolated({
              reliableProdMasks: sortedColoredMasks.slice(0, k),
              extraGenericMana: k,
              genericDiscount: expectedDiscount,
              landMaskOverlay: fixerMask,
            });
            normalProb += weight * ((1 - pFixer) * pNoFix + pFixer * pWithFix);
          } else {
            normalProb += weight * pNoFix;
          }
        }
      }

      const altLow = evalSelfAlternativeProb(turn, drawLow, "prodAware");
      const altHigh =
        drawHigh === drawLow ? altLow : evalSelfAlternativeProb(turn, drawHigh, "prodAware");
      const altProb = altLow + drawFrac * (altHigh - altLow);

      return Math.max(base, Math.min(1, Math.max(normalProb, altProb)));
    });

    if (isCommander) {
      commanderTimelinesByOracle.set(card.oracleId, {
        targetTurn,
        landOnly: landOnlyTimeline,
        tappedAdj: tappedAdjustedTimeline,
        prodAware: producerAwareTimeline,
      });
    }

    // Build situational self-cost-reduction breakdown (strictly preserving colored pip floors, deck-composition caps,
    // and accurate opponent-count timing for Undaunted).
    const selfCostRed = detectSelfCostReduction(card);
    let situationalCost: SituationalCostProfile | undefined;
    if (selfCostRed) {
      const { effectiveGeneric, pipOptions: parsedPips } = parseManaCostV2(cost);
      const rawMinColoredMana = parsedPips.reduce(
        (minPips, opt) => Math.min(minPips, opt.pips.length),
        parsedPips.length > 0 ? parsedPips[0].pips.length : 0,
      );
      const canReduceColored = Boolean(selfCostRed.canReduceColoredPips);
      const minColoredMana = canReduceColored ? 0 : rawMinColoredMana;
      const printedMv = Math.max(0, Math.round(castableMv));
      const maxGenericRed = Math.max(0, Math.min(effectiveGeneric, printedMv - rawMinColoredMana));
      const maxTotalRed = canReduceColored ? printedMv : maxGenericRed;

      const evalConditionalScenario = (label: string, assumedUnits: number) => {
        const appliedRed = Math.min(maxTotalRed, assumedUnits * selfCostRed.reductionPerUnit);
        const effMv = Math.max(minColoredMana, printedMv - appliedRed);
        // Opponents exist from Turn 1 in a 4-player pod (Undaunted: Curtains' Call {2}{B} -> T3, Coastal Breach {3}{U} -> T4).
        // Board/graveyard scaling reaches moderate/high counts in mid-game turns.
        const realisticBoardTurn =
          assumedUnits === 0
            ? printedTargetTurn
            : selfCostRed.scope === "opponents"
              ? 1
              : assumedUnits >= 6
                ? 5
                : assumedUnits >= 3
                  ? 4
                  : 3;
        const scenTargetTurn = Math.max(
          realisticBoardTurn,
          Math.min(timelineLength - 1, Math.ceil(effMv)),
        );
        const scenDrawCount = (isCommander ? 7 : 6) + scenTargetTurn;
        const effTap = effectiveTappedShareAtTurn(scenTargetTurn, pop, card.oracleId);
        // Evaluate exact colored pips + reduced generic mana (and allow Convoke to pay colored pips down to {0}).
        const scenProb =
          effMv === 0
            ? 1
            : appliedRed === 0
              ? (producerAwareTimeline[
                  Math.min(printedTargetTurn, producerAwareTimeline.length - 1)
                ] ?? 0)
              : (() => {
                  let scenBonusDist: number[] = [1, 0, 0, 0, 0, 0, 0];
                  const scenColored: Array<{ mask: number; pReady: number }> = [];
                  for (const producer of producers) {
                    if (producer.oracleId === card.oracleId) continue;
                    const prodTurn = Math.max(0, Math.ceil(producer.manaValue));
                    const readyTurn =
                      producer.isCreature && !producer.hasHaste && !producer.consumesSource
                        ? prodTurn + 1
                        : prodTurn;
                    if (readyTurn > scenTargetTurn) continue;
                    if (producer.consumesSource && prodTurn > scenTargetTurn) continue;
                    const drawWin = Math.min(pop, 6 + Math.max(1, readyTurn));
                    const pDraw =
                      producer.zone === "command"
                        ? 1
                        : hypergeometricAtLeast(pop, producer.quantity, drawWin, 1);
                    const pCast =
                      prodTurn === 0
                        ? 1
                        : hypergeometricAtLeast(pop, totalLandSources, drawWin, prodTurn);
                    const pReady = Math.min(1, pDraw * pCast);
                    if (pReady <= 0.01) continue;
                    scenBonusDist = convolveBonus(
                      scenBonusDist,
                      pReady,
                      Math.max(1, Math.min(4, Math.round(producer.netManaAmount))),
                    );
                    let pm = 0;
                    for (const c of producer.producedColors) pm |= MANA_COLOR_BITS[c];
                    if (pm !== 0) scenColored.push({ mask: pm, pReady });
                  }
                  const topMasks = scenColored
                    .sort((a, b) => b.pReady - a.pReady)
                    .map((c) => c.mask);
                  const genericDiscountToApply = canReduceColored
                    ? Math.min(effectiveGeneric, appliedRed)
                    : appliedRed;
                  let blended = 0;
                  for (let k = 0; k < scenBonusDist.length; k += 1) {
                    const w = scenBonusDist[k];
                    if (w <= 1e-6) continue;
                    blended +=
                      w *
                      evalWithTappedBlend(scenDrawCount, scenTargetTurn, effTap, {
                        reliableProdMasks: topMasks.slice(0, k),
                        extraGenericMana: k,
                        genericDiscount: genericDiscountToApply,
                      });
                  }
                  const reducedFloorProb =
                    canReduceColored && appliedRed > effectiveGeneric
                      ? hypergeometricAtLeast(
                          pop,
                          totalLandSources,
                          scenDrawCount,
                          Math.max(1, effMv),
                        )
                      : 0;
                  return Math.min(
                    1,
                    Math.max(
                      blended,
                      reducedFloorProb,
                      producerAwareTimeline[
                        Math.min(scenTargetTurn, producerAwareTimeline.length - 1)
                      ] ?? 0,
                    ),
                  );
                })();
        return {
          label,
          assumedUnits,
          effectiveManaValue: effMv,
          effectiveManaCostLabel: formatReducedManaCost(cost, appliedRed, canReduceColored),
          targetTurn: scenTargetTurn,
          producerAwareProbability:
            Math.round(Math.max(0, Math.min(1, scenProb)) * 10_000) / 10_000,
        };
      };

      const theoreticalFullUnits = Math.max(
        1,
        Math.ceil(maxTotalRed / selfCostRed.reductionPerUnit),
      );
      // Cap controller-only scaling by physical MTG limits & actual deck composition
      // (e.g. Domain in a 2-color WU deck caps at 2 basic land types -> Draco floor {12}, NOT {0};
      // Affinity for artifacts in a 12-artifact deck caps realistically by mid-game instead of assuming 12 artifacts on T5).
      let fullUnits = theoreticalFullUnits;
      if (selfCostRed.scope === "controller") {
        const snippetLower = selfCostRed.ruleSnippet.toLowerCase();
        if (/\bbasic\s+land\s+type\b/.test(snippetLower)) {
          fullUnits = Math.min(theoreticalFullUnits, maxDeckBasicLandTypes);
        } else if (/\bartifact/.test(snippetLower) || /\bimprovise\b/.test(snippetLower)) {
          fullUnits = Math.min(
            theoreticalFullUnits,
            Math.max(1, Math.round(deckArtifactCopies * 0.25 + 1)),
          );
        } else if (
          /\binstant\s+and\s+sorcery\b/.test(snippetLower) &&
          selfCostRed.kind === "graveyard-cards"
        ) {
          fullUnits = Math.min(
            theoreticalFullUnits,
            Math.max(2, Math.round(deckInstantSorceryCopies * 0.18)),
          );
        } else if (/\bdelve\b/.test(snippetLower) && selfCostRed.kind === "graveyard-cards") {
          fullUnits = Math.min(
            theoreticalFullUnits,
            Math.max(4, Math.round(deckNonlandCopies * 0.14)),
          );
        } else if (
          /\bconvoke\b|\bcreature/.test(snippetLower) &&
          selfCostRed.kind === "controller-permanents"
        ) {
          fullUnits = Math.min(
            theoreticalFullUnits,
            Math.max(2, Math.round(deckCreatureCopies * 0.22 + 2)),
          );
        }
      }
      const midUnits = Math.max(1, Math.floor(fullUnits / 2));
      const pluralUnit = (n: number, singular: string, plural: string) =>
        n === 1 ? singular : plural;
      const examples: SituationalCostProfile["examples"] = [];
      if (selfCostRed.kind === "conditional-fixed") {
        examples.push(evalConditionalScenario("Condition unmet (full printed cost)", 0));
        examples.push(
          evalConditionalScenario(
            `Condition met (-{${selfCostRed.fixedReduction ?? selfCostRed.reductionPerUnit}})`,
            1,
          ),
        );
      } else if (selfCostRed.scope === "opponents") {
        examples.push(evalConditionalScenario("1v1 / 1 opponent remaining", 1));
        examples.push(
          evalConditionalScenario("Standard 4-player pod (3 opponents)", Math.min(3, fullUnits)),
        );
      } else if (selfCostRed.scope === "all-players") {
        const [unitSg, unitPl] =
          selfCostRed.kind === "battlefield-creatures"
            ? ["creature", "creatures"]
            : selfCostRed.kind === "graveyard-cards"
              ? ["card", "cards"]
              : ["permanent", "permanents"];
        examples.push(evalConditionalScenario(`Empty board (0 ${unitPl} across all players)`, 0));
        if (midUnits > 0 && midUnits < fullUnits) {
          examples.push(
            evalConditionalScenario(
              `Moderate table (${midUnits} ${pluralUnit(midUnits, unitSg, unitPl)} across all players)`,
              midUnits,
            ),
          );
        }
        examples.push(
          evalConditionalScenario(
            `Crowded table (${fullUnits}+ ${unitPl} across all players — colored floor)`,
            fullUnits,
          ),
        );
      } else {
        const [unitSg, unitPl] =
          selfCostRed.kind === "graveyard-cards"
            ? ["card in your graveyard", "cards in your graveyard"]
            : selfCostRed.kind === "commander-casts"
              ? ["prior commander cast", "prior commander casts"]
              : ["qualifying permanent you control", "qualifying permanents you control"];
        examples.push(evalConditionalScenario(`Zero setup (0 ${unitPl})`, 0));
        if (midUnits > 0 && midUnits < fullUnits) {
          examples.push(
            evalConditionalScenario(
              `Moderate own setup (${midUnits} ${pluralUnit(midUnits, unitSg, unitPl)})`,
              midUnits,
            ),
          );
        }
        const floorTag = minColoredMana === 0 ? "free floor" : "colored floor";
        const cappedSuffix = fullUnits < theoreticalFullUnits ? " — deck cap" : ` — ${floorTag}`;
        examples.push(
          evalConditionalScenario(
            `Realistic own setup (${fullUnits} ${pluralUnit(fullUnits, unitSg, unitPl)}${cappedSuffix})`,
            fullUnits,
          ),
        );
      }

      situationalCost = situationalCostSchema.parse({
        kind: selfCostRed.kind,
        scope: selfCostRed.scope,
        printedManaValue: printedMv,
        minColoredMana,
        reductionPerUnit: selfCostRed.reductionPerUnit,
        ruleSnippet: selfCostRed.ruleSnippet,
        examples,
      });
    }

    const threeTier = computeThreeTierManaValues(card, {
      situationalMinColoredMana: situationalCost?.minColoredMana,
    });

    return {
      oracleId: card.oracleId,
      name: card.name,
      zone: card.zone,
      quantity: card.quantity,
      isMdfcSpellAndLand: isMdfc,
      rulesManaValue: threeTier.rulesManaValue,
      spellStackManaValue: threeTier.spellStackManaValue,
      ...(threeTier.spellStackManaValueMax !== threeTier.spellStackManaValue
        ? { spellStackManaValueMax: threeTier.spellStackManaValueMax }
        : {}),
      castableManaValue: Math.max(0, castableMv),
      effectiveManaSpentFloor: threeTier.effectiveManaSpentFloor,
      targetTurn,
      landOnlyOnCurve: landOnlyTimeline[targetTurn] ?? 0,
      tappedAdjustedOnCurve: tappedAdjustedTimeline[targetTurn] ?? 0,
      producerAwareOnCurve: producerAwareTimeline[targetTurn] ?? 0,
      producerAwareTimeline,
      ...(situationalCost ? { situationalCost } : {}),
    };
  };

  // Evaluate commanders first (populates `commanderTimelinesByOracle`), then mainboard spells.
  const cards = [
    ...snapshot.commanders.map(evaluateCard),
    ...snapshot.mainboard.filter((c) => !isFrontLand(c)).map(evaluateCard),
  ];

  // Build weighted conditional 0-1 MV fast-mana & M1 1-free-mulligan opening-mana profile.
  const clampProb = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
  const round4 = (v: number) => Math.round(clampProb(v) * 10_000) / 10_000;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const interpHypergeomAtLeast = (
    popSize: number,
    successes: number,
    draws: number,
    needed: number,
  ): number => {
    if (popSize <= 0) return 0;
    const clamped = Math.max(0, Math.min(popSize, successes));
    const lo = Math.floor(clamped);
    const hi = Math.ceil(clamped);
    const pLo = hypergeometricAtLeast(popSize, lo, draws, needed);
    if (hi === lo) return pLo;
    const pHi = hypergeometricAtLeast(popSize, hi, draws, needed);
    return pLo + (clamped - lo) * (pHi - pLo);
  };

  const mainNonlands = snapshot.mainboard.filter((c) => !isFrontLand(c));
  const nonArtifactColoredCopies = mainNonlands
    .filter(
      (c) => !/\bArtifact\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) && c.colors.length > 0,
    )
    .reduce((s, c) => s + c.quantity, 0);
  const cheapArtifactCopies = snapshot.mainboard
    .filter(
      (c) =>
        /\bArtifact\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) &&
        getEffectiveCastableCost(c, castContext).manaValue <= 2,
    )
    .reduce((s, c) => s + c.quantity, 0);
  const cheapLegendaryCopies = mainNonlands
    .filter(
      (c) =>
        /\bLegendary\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) &&
        /\b(?:Creature|Planeswalker)\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) &&
        getEffectiveCastableCost(c, castContext).manaValue <= 2,
    )
    .reduce((s, c) => s + c.quantity, 0);
  const cheapCreatureCopies = mainNonlands
    .filter(
      (c) =>
        /\bCreature\b/.test(c.faceData[0]?.typeLine ?? c.typeLine) &&
        getEffectiveCastableCost(c, castContext).manaValue <= 1,
    )
    .reduce((s, c) => s + c.quantity, 0);
  const minCommanderMv = snapshot.commanders.reduce(
    (min, c) => Math.min(min, getEffectiveCastableCost(c, castContext).manaValue),
    Number.POSITIVE_INFINITY,
  );

  const conditionalFastMana: ConditionalFastManaWeight[] = [];
  const landDiscardFrictionOracleIds: string[] = [];
  let weightedFastManaSources = 0;

  for (const producer of producers) {
    if (producer.zone !== "main") continue;
    const rawCard = allSnapshotCardsByOracle.get(producer.oracleId);
    if (!rawCard || isFrontLand(rawCard)) continue;
    const trueFast = isTrueFastManaProducer(producer, rawCard);
    // Include true fast mana (any MV, e.g. Moxen, Sol Ring, Mana Vault, Grim Monolith, Rituals)
    // AND 1-MV summoning-sick mana dorks (Llanowar Elves / Birds of Paradise) for opening-hand keepability,
    // while strictly excluding slow/delayed 1-MV ramp (Wayfarer's Bauble, Ragavan).
    const isOneMvDork =
      producer.manaValue <= 1 &&
      producer.isCreature &&
      !producer.hasHaste &&
      !/\bdeals?\s+combat\s+damage\b/i.test(rawCard.oracleText ?? "");
    if (!trueFast && !isOneMvDork) continue;
    if (producer.manaValue > 1 && !trueFast) continue;
    const txt = stripManaReminder(rawCard.faceData.map((f) => f.oracleText ?? "").join(" "));
    const otherPop = Math.max(1, librarySize - 1);

    let conditionKind: ConditionalFastManaWeight["conditionKind"] = "unconditional";
    let weight = 1.0;
    let supportCount = totalLandSources;

    if (/\bdiscard\s+a\s+land\s+card\b/i.test(txt)) {
      conditionKind = "discard-land";
      supportCount = totalLandSources;
      weight = hypergeometricAtLeast(otherPop, Math.min(otherPop, supportCount), 6, 1);
      landDiscardFrictionOracleIds.push(producer.oracleId);
    } else if (/\bdiscard\s+your\s+hand\b/i.test(txt)) {
      conditionKind = "discard-hand";
      supportCount = 0;
      weight = 0.3;
    } else if (/\bexile\s+a\s+nonartifact,\s+nonland\s+card\s+from\s+your\s+hand\b/i.test(txt)) {
      conditionKind = "exile-colored-card";
      supportCount = nonArtifactColoredCopies;
      weight = hypergeometricAtLeast(otherPop, Math.min(otherPop, supportCount), 6, 1);
    } else if (/\bmetalcraft\b|\bcontrol\s+three\s+or\s+more\s+artifacts\b/i.test(txt)) {
      conditionKind = "metalcraft-artifacts";
      supportCount = Math.max(0, cheapArtifactCopies - producer.quantity);
      weight = hypergeometricAtLeast(otherPop, Math.min(otherPop, supportCount), 7, 2);
    } else if (
      /\blegendary\s+creatures?\s+and\s+planeswalkers?\s+you\s+control\b|\blegendary\s+creature\s+you\s+control\b/i.test(
        txt,
      )
    ) {
      conditionKind = "legendary-control";
      supportCount =
        cheapLegendaryCopies + (Number.isFinite(minCommanderMv) && minCommanderMv <= 2 ? 1 : 0);
      const cmdWeight =
        minCommanderMv === 0 ? 0.95 : minCommanderMv <= 1 ? 0.85 : minCommanderMv <= 2 ? 0.65 : 0;
      const mainWeight =
        hypergeometricAtLeast(otherPop, Math.min(otherPop, cheapLegendaryCopies), 7, 1) * 0.85;
      weight = Math.max(cmdWeight, mainWeight, 0.2);
    } else if (/\btap\s+an\s+untapped\s+creature\s+you\s+control\b/i.test(txt)) {
      conditionKind = "tap-creature";
      supportCount =
        cheapCreatureCopies + (Number.isFinite(minCommanderMv) && minCommanderMv <= 1 ? 1 : 0);
      weight =
        minCommanderMv <= 1
          ? 0.9
          : Math.max(
              0.15,
              hypergeometricAtLeast(otherPop, Math.min(otherPop, cheapCreatureCopies), 7, 1),
            );
    } else if (producer.consumesSource) {
      conditionKind = "one-shot-burst";
      supportCount = producer.quantity;
      weight = producer.manaValue <= 1 ? 0.72 : 0.45;
    } else if (producer.isCreature && !producer.hasHaste) {
      conditionKind = "summoning-sick-dork";
      supportCount = totalLandSources;
      weight = 0.88 * hypergeometricAtLeast(otherPop, Math.min(otherPop, totalLandSources), 6, 1);
    } else if (producer.manaValue >= 2) {
      // 2-3 MV mana-positive / neutral rocks (e.g. Grim Monolith, Basalt Monolith) need 2 lands first,
      // so they give partial opening-hand acceleration weight (less than 0-1 MV rocks).
      weight = producer.manaValue === 2 ? 0.55 : 0.35;
    }

    const roundedWeight = round4(weight);
    weightedFastManaSources += producer.quantity * roundedWeight;
    conditionalFastMana.push({
      oracleId: producer.oracleId,
      name: rawCard.name,
      quantity: producer.quantity,
      conditionKind,
      weight: roundedWeight,
      supportCount,
    });
  }

  // Also credit Fast Mana Lands (Ancient Tomb, City of Traitors, Crystal Vein, Mishra's Workshop, Gemstone Caverns)
  // for their extra opening-mana acceleration above a standard 1-mana land drop.
  for (const landCard of snapshot.mainboard) {
    if (!isFrontLand(landCard)) continue;
    const fml = classifyFastManaLand(landCard);
    if (!fml) continue;
    const weight = round4(Math.min(1, fml.extraManaBonus * 0.75));
    weightedFastManaSources += landCard.quantity * weight;
    conditionalFastMana.push({
      oracleId: landCard.oracleId,
      name: landCard.name,
      quantity: landCard.quantity,
      conditionKind: fml.kind === "pregame-acceleration" ? "pregame-land" : "fast-mana-land",
      weight,
      supportCount: totalLandSources,
    });
  }

  const effectiveOpeningManaSources = round2(totalLandSources + weightedFastManaSources);
  const safeLib = Math.max(1, librarySize);
  const rawZeroLand = clampProb(
    1 - hypergeometricAtLeast(safeLib, Math.min(safeLib, totalLandSources), 7, 1),
  );
  const rawZeroToOneLand = clampProb(
    1 - hypergeometricAtLeast(safeLib, Math.min(safeLib, totalLandSources), 7, 2),
  );
  const rawUnderTwoMana = clampProb(
    1 - interpHypergeomAtLeast(safeLib, effectiveOpeningManaSources, 7, 2),
  );
  const rawFlood = clampProb(
    hypergeometricAtLeast(safeLib, Math.min(safeLib, totalLandSources), 7, 5),
  );
  const rawScrewUnion = clampProb(Math.max(rawZeroLand, rawUnderTwoMana));
  const rawKeepable = clampProb(1 - rawScrewUnion - rawFlood);
  const mullProb = clampProb(1 - rawKeepable);

  const openingManaProfile: OpeningManaProfile = {
    librarySize: safeLib,
    totalLandSources,
    weightedFastManaSources: round2(weightedFastManaSources),
    effectiveOpeningManaSources,
    conditionalFastMana,
    landDiscardFrictionOracleIds: [...new Set(landDiscardFrictionOracleIds)],
    raw7Card: {
      zeroLandProbability: round4(rawZeroLand),
      zeroToOneLandProbability: round4(rawZeroToOneLand),
      underTwoManaProbability: round4(rawUnderTwoMana),
      keepableOpeningProbability: round4(rawKeepable),
    },
    withOneFreeMulligan: {
      zeroLandProbability: round4(mullProb * rawZeroLand),
      zeroToOneLandProbability: round4(mullProb * rawZeroToOneLand),
      underTwoManaProbability: round4(mullProb * rawUnderTwoMana),
      keepableOpeningProbability: round4(1 - mullProb * mullProb),
    },
  };

  // Deck-level 3-tier MTG CR mana value profile & sensitivity detection
  const nonlandCopiesTotal = cards.reduce((s, c) => s + c.quantity, 0);
  const allDeckCopiesTotal = nonlandCopiesTotal + frontLandCount;
  const castableMvWeightedSum = cards.reduce(
    (s, c) => s + (c.castableManaValue ?? 0) * c.quantity,
    0,
  );
  const rulesMvWeightedSum = cards.reduce((s, c) => s + (c.rulesManaValue ?? 0) * c.quantity, 0);
  const highRulesMvCardCount = cards.reduce(
    (s, c) => s + ((c.rulesManaValue ?? 0) >= 6 ? c.quantity : 0),
    0,
  );
  const freeOrZeroManaSpentSpellCount = cards.reduce(
    (s, c) => s + ((c.effectiveManaSpentFloor ?? c.castableManaValue ?? 1) === 0 ? c.quantity : 0),
    0,
  );

  const caresAboutCardRulesMvOracleIds: string[] = [];
  const caresAboutSpellStackMvOracleIds: string[] = [];
  const caresAboutManaSpentOracleIds: string[] = [];

  for (const rawCard of [...snapshot.commanders, ...snapshot.mainboard]) {
    const txt = stripManaReminder(
      rawCard.faceData.map((f) => f.oracleText ?? "").join("\n") || rawCard.oracleText || "",
    );
    if (!txt) continue;
    if (
      /\bequal\s+to\s+(?:that|the\s+(?:exiled|revealed|discarded|sacrificed|milled))\s+card['’]s\s+mana\s+value\b/i.test(
        txt,
      ) ||
      /\b(?:loses?\s+life|deals?\s+damage|create\s+[^.\n]+?tokens?)\s+[^.\n]*\bequal\s+to\s+(?:that|its|the\s+(?:revealed|exiled))\s+(?:card['’]s\s+)?mana\s+value\b/i.test(
        txt,
      ) ||
      /\bcard\s+with\s+(?:an?\s+)?(?:odd|even)\s+mana\s+value\b/i.test(txt)
    ) {
      caresAboutCardRulesMvOracleIds.push(rawCard.oracleId);
    }
    if (
      /\bwhenever\s+(?:you|a\s+player|an\s+opponent)\s+casts?\s+a\s+[^.\n]*spell\s+with\s+mana\s+value\b/i.test(
        txt,
      ) ||
      /\bcascade\b/i.test(txt) ||
      /\bequal\s+to\s+(?:that\s+spell['’]s\s+mana\s+value|the\s+mana\s+value\s+of\s+(?:that|the)\s+spell)\b/i.test(
        txt,
      ) ||
      /\bcounter\s+target\s+spell\s+with\s+mana\s+value\b/i.test(txt)
    ) {
      caresAboutSpellStackMvOracleIds.push(rawCard.oracleId);
    }
    if (
      /\b(?:amount\s+of\s+|colors?\s+of\s+|no\s+)?mana\s+(?:was\s+)?spent\s+to\s+cast\b/i.test(
        txt,
      ) ||
      /\b(?:converge|adamant|sunburst)\b/i.test(txt)
    ) {
      caresAboutManaSpentOracleIds.push(rawCard.oracleId);
    }
  }

  const manaValueProfile: DeckManaValueProfile = {
    averageCastableNonlandMv:
      nonlandCopiesTotal > 0 ? round2(castableMvWeightedSum / nonlandCopiesTotal) : 0,
    averageRulesNonlandMv:
      nonlandCopiesTotal > 0 ? round2(rulesMvWeightedSum / nonlandCopiesTotal) : 0,
    averageRulesAllCardsMv:
      allDeckCopiesTotal > 0 ? round2(rulesMvWeightedSum / allDeckCopiesTotal) : 0,
    highRulesMvCardCount,
    freeOrZeroManaSpentSpellCount,
    caresAboutCardRulesMvOracleIds: [...new Set(caresAboutCardRulesMvOracleIds)].sort(),
    caresAboutSpellStackMvOracleIds: [...new Set(caresAboutSpellStackMvOracleIds)].sort(),
    caresAboutManaSpentOracleIds: [...new Set(caresAboutManaSpentOracleIds)].sort(),
  };

  return manaAnalysisV2Schema.parse({
    schemaVersion: "ManaAnalysisV2@2",
    policyVersion: options.policyVersion,
    model: options.model,
    quantities: {
      frontLandCount,
      mdfcBackLandCount,
      totalLandSources,
      alwaysTappedLands,
      conditionalTappedLands,
      untappedLands,
      bounceLands,
      fetchLands,
      nonlandProducers,
    },
    pipDemand,
    landSources,
    producerSources,
    landDrops,
    openingManaProfile,
    manaValueProfile,
    cards,
  });
}
