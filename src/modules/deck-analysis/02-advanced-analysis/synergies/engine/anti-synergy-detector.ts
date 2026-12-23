import { z } from "zod";
import {
  hasFrontType,
  isPermanentCard,
  fullOracleText,
  frontOracleText,
  stripReminder,
  extractTextFilterConstraints,
  cardSatisfiesConstraints,
  matchesRefinedCard,
  isOpponentOnlyTrigger,
  triggerOnlyBenefitsOtherPlayers,
  isSelfEtbTrigger,
  isOneShotSelfCastTrigger,
} from "./selector-predicates";
import type { GyConsumer, MechanismEngineContext } from "./mechanism-contracts";

export function detectAntiSynergyFamilies(
  ctx: MechanismEngineContext,
  gyConsumers: GyConsumer[],
): void {
  const {
    effectiveFacts,
    commanderMaxManaValue,
    spellCards,
    entries,
    entriesByOracle,
    byOp,
    triggers,
    addRelation,
    cardEnd,
    abEnd,
    cardTextEnd,
  } = ctx;

  // ---------- 8. Anti-Synergy Families (Precision-Hardened) ----------
  // 8a. Bulk graveyard shuffle/wipe vs own graveyard consumers, PLUS graveyard-exile-own-cards vs graveyard-count/same-name-in-GY engines
  for (const fact of effectiveFacts) {
    const textClean = stripReminder(frontOracleText(fact));
    const firstAb = entriesByOracle.get(fact.oracleId)?.[0];
    const from = firstAb ? abEnd(firstAb, "instructions/0") : cardTextEnd(fact, "oracleText");
    if (
      /\bshuffle (?:your|all cards from your) graveyard into your library\b|\bexile all cards from your graveyard\b/i.test(
        textClean,
      )
    ) {
      for (const consumer of gyConsumers) {
        if (consumer.fact.oracleId === fact.oracleId) continue;
        addRelation({
          family: "shared-graveyard-card",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from,
          to: consumer.endpoint,
          objectOracleIds: [fact.oracleId, consumer.fact.oracleId],
          conditions: [
            "Bulk graveyard shuffle/exile empties your graveyard needed by recursion/graveyard payoffs.",
          ],
          event: "competing-graveyard-access",
        });
      }
    }
    // Own-graveyard exile consumers (Escape / Mizzix's Mastery / Arcane Bombardment / Spellweaver Helix) vs
    // engines requiring cards to REMAIN in your graveyard (Locket of Yesterdays / Pyromancer Ascension / Harness the Storm).
    const exilesOwnGy =
      /\b(?:escape\s*[—–-]|has\s+escape|exile\s+(?:target|two|each|all|an?\s+instant|an?\s+sorcery|three|\d+)\s+[^.;\n]*\bfrom\s+(?:your|a\s+single)\s+graveyard)\b/i.test(
        textClean,
      );
    if (exilesOwnGy) {
      for (const gyKeeper of effectiveFacts) {
        if (gyKeeper.oracleId === fact.oracleId) continue;
        const keeperText = stripReminder(frontOracleText(gyKeeper));
        if (
          !/\bsame\s+name\s+as\s+(?:that|a)\s+spell\s+in\s+your\s+graveyard\b|\bfor\s+each\s+card\s+with\s+the\s+same\s+name\s+as\s+that\s+spell\s+in\s+your\s+graveyard\b|\bcast\s+target\s+card\s+with\s+the\s+same\s+name\s+from\s+your\s+graveyard\b/i.test(
            keeperText,
          )
        ) {
          continue;
        }
        const kAb = entriesByOracle.get(gyKeeper.oracleId)?.[0];
        addRelation({
          family: "shared-graveyard-card",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from,
          to: kAb ? abEnd(kAb, "instructions/0") : cardTextEnd(gyKeeper, "oracleText"),
          objectOracleIds: [fact.oracleId, gyKeeper.oracleId],
          conditions: [
            "Exiling cards from your graveyard reduces or turns off engines that require matching cards to remain in your graveyard.",
          ],
          event: "graveyard-exile-vs-graveyard-count",
        });
      }
    }
  }

  // 8b. Stax / symmetric hate self-conflicts (static global locks + symmetric zero-mana cast counters + draw-step skips!)
  for (const item of entries) {
    const lineText = stripReminder(frontOracleText(item.fact));
    const fullItemText = stripReminder(fullOracleText(item.fact));

    // Symmetric zero-mana-spent / colorless-cast counter lock (Vexing Bauble, Void Mirror)
    const isSymmetricFreeCastCounter =
      item.ability.kind === "triggered" &&
      item.ability.instructions.some((c) => c.operation === "counter") &&
      !/\b(?:an|each)\s+opponent\s+casts\b/i.test(lineText) &&
      /\bif\s+no\s+(?:colored\s+)?mana\s+was\s+spent\s+to\s+cast\s+it,\s*counter\s+that\s+spell\b/i.test(
        lineText,
      );
    if (isSymmetricFreeCastCounter) {
      for (const victim of spellCards) {
        if (victim.oracleId === item.fact.oracleId) continue;
        const vFull = stripReminder(fullOracleText(victim));
        const vCost = victim.faces[0]?.manaCost ?? "";
        const isZeroMv = victim.manaValue === 0;
        const isPhyrexianFree = /^(\{[WUBRGC]\/P\})+$/i.test(vCost.trim());
        const isSelfFreeAlt =
          /\byou\s+may\s+cast\s+this\s+spell\s+without\s+paying\s+its\s+mana\s+cost\b|\brather\s+than\s+pay(?:ing)?\s+this\s+spell['’]s\s+mana\s+cost\b/i.test(
            vFull,
          );
        const castsFreeSpells =
          /\b(?:cast|play)\s+(?:them|it|that\s+card|the\s+exiled\s+cards?|those\s+cards?|up\s+to\s+two[^.\n]*)\s+without\s+paying\s+(?:their|its)\s+mana\s+costs?\b|\bplot\s+\{/i.test(
            vFull,
          );
        if (!isZeroMv && !isPhyrexianFree && !isSelfFreeAlt && !castsFreeSpells) continue;
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: cardEnd(victim),
          objectOracleIds: [item.fact.oracleId, victim.oracleId],
          conditions: [
            "Symmetric zero-mana cast counter lock counters your own 0-MV, free alternative-cost, or free-cast spells unless removed/sacrificed first.",
          ],
          event: "free-cast-lock-conflict",
        });
      }
    }

    // Draw-step skip (e.g., Wild Wasteland: "Skip your draw step.") vs top-of-library placement (Mystic Sanctuary, top-deck tutors)
    const skipsDrawStep =
      item.ability.kind === "static" && /\bskip\s+your\s+draw\s+step\b/i.test(fullItemText);
    if (skipsDrawStep) {
      for (const topPlacer of effectiveFacts) {
        if (topPlacer.oracleId === item.fact.oracleId) continue;
        const tpText = stripReminder(frontOracleText(topPlacer));
        if (
          !/\bput\s+(?:that\s+card|target\s+[^.\n]+|it)\s+on\s+top\s+of\s+your\s+library\b/i.test(
            tpText,
          )
        )
          continue;
        const tpAb = entriesByOracle.get(topPlacer.oracleId)?.[0];
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: tpAb ? abEnd(tpAb, "instructions/0") : cardTextEnd(topPlacer, "oracleText"),
          objectOracleIds: [item.fact.oracleId, topPlacer.oracleId],
          conditions: [
            "Skipping your draw step prevents naturally drawing cards placed on top of your library.",
          ],
          event: "draw-step-skip-vs-topdeck",
        });
      }
    }

    const hasGlobalGyExileLock =
      item.ability.kind === "static" &&
      (item.ability.instructions.some(
        (c) =>
          c.operation === "replacement-effect" &&
          /\bif a card(?:\s+or\s+token)?\s+would be put into a graveyard\b.*\bexile it instead\b/i.test(
            c.statement,
          ) &&
          !/\ban opponent['’]s graveyard\b/i.test(c.statement),
      ) ||
        (/\bif a card(?:\s+or\s+token)?\s+would be put into a graveyard from anywhere,\s*exile it instead\b/i.test(
          lineText,
        ) &&
          !/\ban opponent['’]s graveyard\b/i.test(lineText)));
    if (hasGlobalGyExileLock) {
      for (const gyConsumer of gyConsumers) {
        if (gyConsumer.fact.oracleId === item.fact.oracleId) continue;
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: gyConsumer.endpoint,
          objectOracleIds: [item.fact.oracleId, gyConsumer.fact.oracleId],
          conditions: [
            "Static global graveyard replacement exile disables own graveyard recursion.",
          ],
          event: "graveyard-hate-conflict",
        });
      }
    }

    const locksArtifacts =
      item.ability.kind === "static" &&
      !/\bopponents control\b/i.test(lineText) &&
      (item.ability.instructions.some(
        (c) =>
          /activation-restriction|cant-activate/i.test(c.operation) &&
          /\bartifacts?\b/i.test(c.statement) &&
          !/\bopponents?\b/i.test(c.statement),
      ) ||
        /activated abilities of artifacts can't be activated/i.test(lineText));
    if (locksArtifacts) {
      for (const act of entries.filter(
        (e) => e.ability.kind === "activated" && hasFrontType(e.fact, "Artifact"),
      )) {
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: abEnd(act, "costs/0"),
          objectOracleIds: [item.fact.oracleId, act.fact.oracleId],
          conditions: ["Artifact activation lock disables own artifact abilities."],
          event: "artifact-lock-conflict",
        });
      }
    }

    const locksCreatures =
      item.ability.kind === "static" &&
      !/\bopponents control\b/i.test(lineText) &&
      (item.ability.instructions.some(
        (c) =>
          /activation-restriction|cant-activate/i.test(c.operation) &&
          /\bcreatures?\b/i.test(c.statement) &&
          !/\bopponents?\b/i.test(c.statement),
      ) ||
        /activated abilities of creatures can't be activated/i.test(lineText));
    if (locksCreatures) {
      for (const act of entries.filter((e) => {
        if (e.ability.kind !== "activated" || !hasFrontType(e.fact, "Creature")) return false;
        // CR 113.6: "Activated abilities of creatures can't be activated" (Cursed Totem, Linvala) ONLY affects
        // creature permanents on the battlefield — NEVER hand-only abilities (Cycling, Channel, Radiant Solar discard).
        const scopeZones = (
          e.ability as { functionScope?: { kind?: string; zones?: readonly string[] } }
        ).functionScope?.zones;
        if (scopeZones && scopeZones.length > 0 && !scopeZones.includes("battlefield"))
          return false;
        const hasDiscardSelfCost = (e.ability.costs ?? []).some((c) => c.kind === "discard");
        if (hasDiscardSelfCost && /\bdiscard\s+(?:this\s+card|~)\b/i.test(frontOracleText(e.fact)))
          return false;
        return true;
      })) {
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: abEnd(act, "costs/0"),
          objectOracleIds: [item.fact.oracleId, act.fact.oracleId],
          conditions: ["Creature activation lock disables own creature abilities."],
          event: "creature-lock-conflict",
        });
      }
    }

    const hasSymmetricSpellCap =
      item.ability.kind === "static" &&
      !/\b(?:each|your)\s+opponents?\s+can't\b/i.test(lineText) &&
      (item.ability.instructions.some(
        (c) =>
          (c.operation === "cast-permission" || c.operation === "cast-restriction") &&
          /each player.*can't cast more than one|only cast .* one .* spell/i.test(c.statement),
      ) ||
        /each player (?:who has cast a nonartifact spell this turn )?can't cast (?:more than one(?:\s+non-[a-z-]+)?\s+spell|additional)/i.test(
          lineText,
        ));
    if (hasSymmetricSpellCap) {
      for (const trig of triggers.filter(
        (t) =>
          t.event.kind === "spell-cast" &&
          !isOpponentOnlyTrigger(t.item, t.event) &&
          !isOneShotSelfCastTrigger(t.item, t.event) &&
          // Exclude negative cast-counter stax locks (Vexing Bauble, Void Mirror) — those stack WITH Rule of Law, never conflict!
          !t.item.ability.instructions.some((ins) => ins.operation === "counter") &&
          !triggerOnlyBenefitsOtherPlayers(t.item),
      )) {
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: abEnd(trig.item, `events/${trig.eventIdx}`),
          objectOracleIds: [item.fact.oracleId, trig.item.fact.oracleId],
          conditions: [
            "Symmetric one-spell-per-turn cap limits own multi-spell cast-trigger velocity.",
          ],
          event: "spell-cap-conflict",
        });
      }
    }

    // Symmetric one-card-draw-per-turn cap (e.g., Spirit of the Labyrinth: "Each player can't draw more than one card each turn.")
    // conflicts with the controller's own draw engines (triggered/activated draw) and multi-card draw spells.
    const hasSymmetricDrawCap =
      item.ability.kind === "static" &&
      !/\b(?:each|your)\s+opponents?\s+can't\b/i.test(lineText) &&
      (item.ability.instructions.some(
        (c) =>
          c.operation === "draw-restriction" &&
          /each player.*can't draw more than one|can't draw more than one card each turn/i.test(
            c.statement,
          ),
      ) ||
        /each player can't draw more than one card each turn/i.test(lineText));
    if (hasSymmetricDrawCap) {
      for (const drawEntry of byOp.get("draw") ?? []) {
        if (drawEntry.item.fact.oracleId === item.fact.oracleId) continue;
        const drawText = stripReminder(frontOracleText(drawEntry.item.fact));
        const isOpponentOnlyDraw =
          /\b(?:an|each|target)\s+opponent\s+draws?\b/i.test(drawEntry.clause.statement) &&
          !/\byou\s+draw\b|\beach\s+player\s+draws?\b/i.test(drawEntry.clause.statement);
        if (isOpponentOnlyDraw) continue;
        const isOngoingEngine =
          drawEntry.item.ability.kind === "triggered" ||
          drawEntry.item.ability.kind === "activated";
        const drawsMultiple =
          /\bdraw\s+(?:two|three|four|five|six|seven|x|[2-9]|\d{2,})\s+cards?\b|\bdraws?\s+cards?\s+equal\s+to\b/i.test(
            `${drawEntry.clause.statement} ${drawText}`,
          );
        if (!isOngoingEngine && !drawsMultiple) continue;
        addRelation({
          family: "stax-self-conflict",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(item, "instructions/0"),
          to: abEnd(drawEntry.item, `instructions/${drawEntry.clauseIdx}`),
          objectOracleIds: [item.fact.oracleId, drawEntry.item.fact.oracleId],
          conditions: [
            "Symmetric one-card-draw-per-turn lock suppresses own extra draw engines and multi-card draw effects.",
          ],
          event: "draw-cap-conflict",
        });
      }
    }
  }

  // 8c. Symmetric board wipes vs ongoing permanent engines (oracle-text + qualifier/power/MV/exclusion-aware; strictly excludes one-sided opponent-only wipes like Anzrag's Rampage / Vandalblast / Cyclonic Rift!)
  const wipes = (byOp.get("destroy") ?? []).filter(({ clause }) =>
    /\b(?:destroy all|destroy each)\b/i.test(clause.statement),
  );
  for (const wipe of wipes) {
    const wipeQuery = wipe.item.ability.queries.find(
      (q) =>
        wipe.clause.queryKeys.includes(q.queryKey) &&
        q.kind === "objects" &&
        q.objects &&
        q.location?.kind !== "event-context",
    );
    const oracleDestroyClause =
      /\bdestroy\s+(?:all|each)\s+[^.;\n]+/i.exec(
        stripReminder(frontOracleText(wipe.item.fact)),
      )?.[0] ?? "";
    const wipeMetaText = [oracleDestroyClause, wipe.clause.statement, wipeQuery?.qualifier ?? ""]
      .filter(Boolean)
      .join(" ");
    // Skip asymmetric opponent-only wipes (e.g. "Destroy all artifacts you don't control", "opponents control").
    if (
      wipeQuery?.relation === "not-controlled-by" ||
      wipeQuery?.perspective === "opponent" ||
      wipeQuery?.perspective === "each-opponent" ||
      /\byou\s+don['’]t\s+control\b|\b(?:an\s+|each\s+|your\s+)?opponents?\s+controls?\b/i.test(
        wipeMetaText,
      )
    ) {
      continue;
    }
    const oracleDestroyConstraints = oracleDestroyClause
      ? extractTextFilterConstraints(oracleDestroyClause)
      : null;
    const wipeExplicitlyTargetsLands =
      /\b(?:destroy all lands|destroy each land)\b/i.test(wipeMetaText) ||
      Boolean(
        wipeQuery?.objects?.anyOf.some((b) =>
          b.allOf.some(
            (p) => p.kind === "card-type" && (p.operator ?? "is") === "is" && p.value === "Land",
          ),
        ),
      );

    for (const trig of triggers.filter(
      (t) => t.item.ability.kind === "triggered" && isPermanentCard(t.item.fact),
    )) {
      if (wipe.item.fact.oracleId === trig.item.fact.oracleId) continue;
      if (
        isSelfEtbTrigger(trig.item, trig.event) ||
        isOneShotSelfCastTrigger(trig.item, trig.event)
      )
        continue;
      if (hasFrontType(trig.item.fact, "Land") && !wipeExplicitlyTargetsLands) continue;

      const matchesOracleClause = oracleDestroyConstraints
        ? cardSatisfiesConstraints(trig.item.fact, oracleDestroyConstraints)
        : true;
      const affected =
        matchesOracleClause &&
        matchesRefinedCard(trig.item.fact, wipeQuery?.objects, wipeMetaText, {
          sourceOracleId: wipe.item.fact.oracleId,
          zone: "battlefield",
          commanderMaxManaValue,
        });

      if (affected) {
        addRelation({
          family: "symmetric-wipe-exposure",
          polarity: "anti-synergy",
          reliabilityTier: "contested",
          from: abEnd(wipe.item, `instructions/${wipe.clauseIdx}`),
          to: abEnd(trig.item, `events/${trig.eventIdx}`),
          objectOracleIds: [trig.item.fact.oracleId],
          conditions: [
            oracleDestroyClause || wipe.clause.statement,
            "Symmetric board wipe can remove own ongoing triggered engine.",
          ],
          event: "symmetric-wipe-risk",
        });
      }
    }
  }
}
