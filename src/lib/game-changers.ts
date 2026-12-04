import { normalizeName } from "./deck";
import policy from "../../config/policies/commander-brackets-2026-02-09.json";
import verification from "../../config/policies/game-changers-2026-10-28-verification.json";
export const GAME_CHANGER_POLICY_VERSION = policy.policyVersion;
export const GAME_CHANGER_CHECKED_AT = verification.checkedAt;
export const GAME_CHANGER_SOURCE_URL = "https://magic.wizards.com/en/formats/commander#gamechangers";
const names = new Set(policy.gameChangers.map(normalizeName));
export function isGameChangerName(name: string): boolean {
  return names.has(normalizeName(name)) || names.has(normalizeName(name.split(/\s*\/\/\s*/)[0]));
}
