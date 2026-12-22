import { normalizeName } from "./deck";
import policy from "../../config/policies/commander-brackets-2026-12-14.json";
export const GAME_CHANGER_POLICY_VERSION = policy.policyVersion;
export const GAME_CHANGER_CHECKED_AT = policy.capturedAt;
export const GAME_CHANGER_SOURCE_URL = "https://magic.wizards.com/en/formats/commander#gamechangers";
const names = new Set(policy.gameChangers.map(normalizeName));
const permanentFastManaNames = new Set((policy.permanentFastManaGameChangers ?? []).map(normalizeName));
export function isGameChangerName(name: string): boolean {
  return names.has(normalizeName(name)) || names.has(normalizeName(name.split(/\s*\/\/\s*/)[0]));
}
export function isPermanentFastManaGameChangerName(name: string): boolean {
  return permanentFastManaNames.has(normalizeName(name)) || permanentFastManaNames.has(normalizeName(name.split(/\s*\/\/\s*/)[0]));
}
