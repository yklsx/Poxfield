import type Database from "better-sqlite3";
import { resolveCardNames } from "@/lib/cards";
import type { AssistantAnalysisPack } from "@/modules/deck-analysis/04-report/contracts";
import type { AssistantProposalRequest } from "./contracts";

export type PreflightResult =
  | {
      ok: true;
      keepOracleIds: Set<string>;
      banOracleIds: Set<string>;
      requestedCutOracleIds: Set<string>;
      requestedAddOracleIds: Set<string>;
      skipLlmSearchPlan: boolean;
    }
  | {
      ok: false;
      clarifyingQuestions: string[];
      summary: string;
    };

/**
 * 0-LLM deterministic preflight check: catches mechanical contradictions (e.g., cutting a
 * protected commander/keep card, requesting an off-color or unknown card, or banning a card
 * also explicitly requested) before spending any provider tokens.
 */
export function runAssistantPreflight(input: {
  request: AssistantProposalRequest;
  pack: AssistantAnalysisPack;
  db: Database.Database;
  preferredLang: string;
  liveMainboardOracleIds?: ReadonlySet<string>;
}): PreflightResult {
  const { request, pack, db, preferredLang, liveMainboardOracleIds } = input;
  const isZh = preferredLang === "zhs" || preferredLang === "zht";
  const questions: string[] = [];

  const commanderIds = new Set(pack.deckIdentity.commanders.map((c) => c.oracleId));
  const keepOracleIds = new Set<string>([...commanderIds, ...(request.keepOracleIds ?? [])]);
  const banOracleIds = new Set<string>(request.banOracleIds ?? []);
  const rosterByOracle = new Map(pack.deckRoster.map((c) => [c.oracleId, c]));
  const allowedColors = new Set<string>(pack.assistantConstraints.allowedColorIdentity);

  const requestedCutOracleIds = new Set<string>();
  if (request.requestedCutNames && request.requestedCutNames.length > 0) {
    const resolved = resolveCardNames(request.requestedCutNames, db);
    for (const item of resolved) {
      if (!item.card) {
        questions.push(
          isZh
            ? `未在本地卡库中找到指定移出牌「${item.inputName}」，请确认牌名拼写。`
            : `Could not resolve requested cut card "${item.inputName}" in the local card database. Please check its spelling.`,
        );
        continue;
      }
      if (commanderIds.has(item.card.oracle_id)) {
        questions.push(
          isZh
            ? `首版智能辅助默认锁定指挥官「${item.card.name}」，仅调整 99 张主牌。请确认是否保留当前指挥官并改为调整主牌？`
            : `Commander "${item.card.name}" is locked in Assistant v1 (99-card mainboard swaps only). Would you like to keep your commander and tune the 99 instead?`,
        );
        continue;
      }
      const existsInMainboard = liveMainboardOracleIds
        ? liveMainboardOracleIds.has(item.card.oracle_id)
        : rosterByOracle.has(item.card.oracle_id);
      if (!existsInMainboard) {
        questions.push(
          isZh
            ? `「${item.card.name}」目前不在你的主牌表中，无法作为移出牌，请确认你想移除哪张牌？`
            : `"${item.card.name}" is not currently in your mainboard. Which card from your deck would you like to cut instead?`,
        );
        continue;
      }
      if (keepOracleIds.has(item.card.oracle_id)) {
        questions.push(
          isZh
            ? `「${item.card.name}」同时出现在“保留牌”与“指定移出牌”中，请确认是保留还是移出？`
            : `"${item.card.name}" is both marked as Keep and requested as a Cut. Should we keep it or cut it?`,
        );
        continue;
      }
      requestedCutOracleIds.add(item.card.oracle_id);
    }
  }

  const requestedAddOracleIds = new Set<string>();
  if (request.requestedAddNames && request.requestedAddNames.length > 0) {
    const resolved = resolveCardNames(request.requestedAddNames, db);
    for (const item of resolved) {
      if (!item.card) {
        questions.push(
          isZh
            ? `未在本地卡库中找到指定加入牌「${item.inputName}」，请确认牌名拼写。`
            : `Could not resolve requested addition "${item.inputName}" in the local card database. Please check its spelling.`,
        );
        continue;
      }
      if (!item.card.legal_commander) {
        questions.push(
          isZh
            ? `「${item.card.name}」在当前本地卡库中不是 Commander 合法牌，需要更换其他候选吗？`
            : `"${item.card.name}" is not Commander-legal in the current local card snapshot. Would you like an alternative?`,
        );
        continue;
      }
      if (item.card.color_identity.some((c) => !allowedColors.has(c))) {
        questions.push(
          isZh
            ? `「${item.card.name}」超出了指挥官颜色身份（${pack.assistantConstraints.allowedColorIdentity.join("") || "C"}），无法加入。是否需要同功能的合色替代？`
            : `"${item.card.name}" is outside your commander's color identity (${pack.assistantConstraints.allowedColorIdentity.join("") || "C"}). Would you like an in-identity alternative?`,
        );
        continue;
      }
      if (banOracleIds.has(item.card.oracle_id)) {
        questions.push(
          isZh
            ? `「${item.card.name}」同时出现在“禁牌”与“指定加入牌”中，请确认是否允许加入？`
            : `"${item.card.name}" is both banned and requested as an addition. Should we allow it?`,
        );
        continue;
      }
      requestedAddOracleIds.add(item.card.oracle_id);
    }
  }

  if (questions.length > 0) {
    return {
      ok: false,
      clarifyingQuestions: questions.slice(0, 3),
      summary: isZh
        ? "检测到约束存在直接冲突或卡牌无法解析，请先确认以下问题后再生成换牌建议："
        : "Some constraints conflict or could not be resolved. Please clarify before generating suggestions:",
    };
  }

  // Skip LLM Call #1 (SearchPlan) when user explicitly supplied enough named add cards
  // and didn't ask for open-ended discovery.
  const skipLlmSearchPlan =
    requestedAddOracleIds.size > 0 &&
    requestedCutOracleIds.size > 0 &&
    request.userPrompt.trim().length < 20;

  return {
    ok: true,
    keepOracleIds,
    banOracleIds,
    requestedCutOracleIds,
    requestedAddOracleIds,
    skipLlmSearchPlan,
  };
}
