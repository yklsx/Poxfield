import { describe, expect, it } from "vitest";
import { createMechanismFixture } from "./__fixtures__/mechanism-fixture";
import { createSemanticArtifactHash as hash } from "@/lib/workflow/semantic-cache";
import * as identities from "./capability-identity";
function fixture() {
  const original = createMechanismFixture().s20Output.cards[0].abilities[0];
  return { oracleId: "synthetic-source", semanticKey: "a".repeat(64), profileHash: "b".repeat(64), abilities: [original] };
}
describe("shared evidence-bound capability and mechanism identity", () => {
  it("keeps an intrinsic ability identity independent from deck, printing, quantity and array order", () => {
    const profile = fixture(), first = identities.collectCapabilityIdentities([profile]);
    const second = identities.collectCapabilityIdentities([{ ...profile, quantity: 7, zone: "command", printingId: "different", snapshotHash: "c".repeat(64) }]);
    expect(first).toEqual(second); expect(first[0].abilityId).toMatch(/^ability:[a-f0-9]{64}$/);
  });
  it("changes identity with exact ability semantics, mode, fact version or evidence-bound profile", () => {
    const profile = fixture(), before = identities.collectCapabilityIdentities([profile])[0].abilityId;
    for (const changed of [
      { ...profile, profileHash: "c".repeat(64) }, { ...profile, semanticKey: "c".repeat(64) },
      { ...profile, abilities: [{ ...profile.abilities[0], modeGroup: "synthetic-mode" }] },
      { ...profile, abilities: [{ ...profile.abilities[0], costs: { ...profile.abilities[0].costs, mana: "{1}" } }] },
    ]) expect(identities.collectCapabilityIdentities([changed])[0].abilityId).not.toBe(before);
  });
  it("merges exact mechanism discoveries while preserving all independent origins", () => {
    const abilities = identities.collectCapabilityIdentities([fixture()]), abilityId = abilities[0].abilityId;
    const mechanism = { schemaVersion: "MechanismIdentityInput@1", abilityIds: [abilityId], relations: [], requirements: [{ key: "synthetic-cost", kind: "resource", expression: { value: 1 } }], orderedSteps: [abilityId] };
    const sources = ["spellbook", "bounded-mechanism"].map((sourceKind) => ({ mechanism, source: { sourceKind, sourceId: `synthetic-${sourceKind}`, sourceVersion: "test", sourceHash: hash(sourceKind), evidenceIds: ["synthetic-evidence"] } }));
    const combined = identities.deduplicateMechanismDiscoveries(sources, abilities);
    expect(combined).toHaveLength(1); expect(combined[0].sources).toHaveLength(2);
    expect(identities.deduplicateMechanismDiscoveries([...sources].reverse(), abilities)).toEqual(combined);
  });
  it("does not merge the same cards/abilities under different conditions, modes, or execution order", () => {
    const original = fixture(), profiles = [original, { ...original, oracleId: "synthetic-second", semanticKey: "c".repeat(64) }], abilities = identities.collectCapabilityIdentities(profiles), ids = abilities.map((ability) => ability.abilityId);
    const mechanism = { schemaVersion: "MechanismIdentityInput@1", abilityIds: ids, relations: [{ from: ids[0], to: ids[1], eventKey: "synthetic-event" }], requirements: [{ key: "mode", kind: "mode", expression: { selected: "A" } }], orderedSteps: ids };
    const changed = { ...mechanism, requirements: [{ key: "mode", kind: "mode", expression: { selected: "B" } }] };
    const reversed = { ...mechanism, orderedSteps: [...ids].reverse() };
    const source = { sourceKind: "bounded-mechanism", sourceId: "synthetic", sourceVersion: "test", sourceHash: hash("source"), evidenceIds: ["synthetic-evidence"] };
    expect(identities.deduplicateMechanismDiscoveries([mechanism, changed, reversed].map((mechanism) => ({ mechanism, source })), abilities)).toHaveLength(3);
  });
  it("refuses unknown abilities, duplicate references and incomplete discovery evidence", () => {
    const abilities = identities.collectCapabilityIdentities([fixture()]), abilityId = abilities[0].abilityId;
    const mechanism = { schemaVersion: "MechanismIdentityInput@1", abilityIds: [abilityId], relations: [], requirements: [], orderedSteps: [abilityId] };
    const source = { sourceKind: "spellbook", sourceId: "synthetic", sourceVersion: "test", sourceHash: hash("source"), evidenceIds: ["synthetic-evidence"] };
    expect(() => identities.deduplicateMechanismDiscoveries([{ mechanism: { ...mechanism, abilityIds: ["unknown"] }, source }], abilities)).toThrow(/ability|identit/i);
    expect(() => identities.deduplicateMechanismDiscoveries([{ mechanism: { ...mechanism, abilityIds: [abilityId, abilityId] }, source }], abilities)).toThrow(/duplicate/i);
    expect(() => identities.deduplicateMechanismDiscoveries([{ mechanism, source: { ...source, evidenceIds: [] } }], abilities)).toThrow();
  });
});
