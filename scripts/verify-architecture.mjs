import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const syncMode = process.argv.includes('--sync-inventories');
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'config/implementation-map.json'), 'utf8'),
);

const ALLOWED_PLACEMENTS = new Set([
  'module-owned',
  'provenance-sensitive-original',
  'shared-original',
  'preserved-source',
  'framework-convention',
  'compatibility-export',
  'legacy-isolated',
]);

const ALLOWED_ROLES = new Set([
  'implementation',
  'test',
  'command',
  'command-support',
  'next-entry',
  'validation-data',
  'fixture',
  'test-support',
  'contract',
  'documentation',
]);

const STAGE_ORDER = {
  '01-basic-analysis': 1,
  '02-advanced-analysis': 2,
  '03-review-and-evaluation': 3,
  '04-report': 4,
};

const M3_SUBDOMAIN_ORDER = {
  kernel: 0,
  audit: 1,
  roles: 2,
  access: 3,
  feasibility: 4,
  evaluation: 5,
};

// Frozen baseline of existing version-suffixed module files.
// Adding a new `-vN.ts` file requires explicit review and whitelist update.
const VERSIONED_MODULE_WHITELIST = new Set([
  'src/modules/data-foundation/card-facts-v2.ts',
  'src/modules/data-foundation/semantics/capability-projection-v2.ts',
  'src/modules/deck-analysis/01-basic-analysis/basic-v2.ts',
  'src/modules/deck-analysis/01-basic-analysis/construction-v2.ts',
  'src/modules/deck-analysis/01-basic-analysis/mana-v2.ts',
  'src/modules/deck-analysis/01-basic-analysis/roles/role-taxonomy-v3.ts',
  'src/modules/deck-analysis/01-basic-analysis/serializable-workflow-v2.ts',
  'src/modules/deck-analysis/01-basic-analysis/static/static-characteristics-v2.ts',
  'src/modules/deck-analysis/01-basic-analysis/workflow-v2.ts',
  'src/modules/deck-analysis/02-advanced-analysis/archetype-classifier-v2.ts',
  'src/modules/deck-analysis/02-advanced-analysis/combos/combo-v2.ts',
  'src/modules/deck-analysis/02-advanced-analysis/combos/spellbook-metadata-v2.ts',
  'src/modules/deck-analysis/02-advanced-analysis/engine-discovery/engine-discovery-v1.ts',
  'src/modules/deck-analysis/02-advanced-analysis/initial-plan/plan-v2.ts',
  'src/modules/deck-analysis/02-advanced-analysis/synergies/mechanism-engine-v2.ts',
  'src/modules/deck-analysis/02-advanced-analysis/synergies/synergy-scoring-v2.ts',
  'src/modules/deck-analysis/02-advanced-analysis/workflow-v2.ts',
  'src/modules/deck-analysis/03-review-and-evaluation/audit/final-ledger-v2.ts',
  'src/modules/deck-analysis/03-review-and-evaluation/evaluation/bracket-policy-v2.ts',
  'src/modules/deck-analysis/03-review-and-evaluation/evaluation/evidence-confidence-v2.ts',
  'src/modules/deck-analysis/03-review-and-evaluation/evaluation/feature-aggregate-v2.ts',
  'src/modules/deck-analysis/03-review-and-evaluation/evaluation/power-estimate-v2.ts',
  'src/modules/deck-analysis/03-review-and-evaluation/evaluation/structural-interval-v2.ts',
  'src/modules/deck-analysis/03-review-and-evaluation/reusable-workflow-v1.ts',
  'src/modules/deck-analysis/03-review-and-evaluation/workflow-v2.ts',
  'src/modules/deck-analysis/04-report/assistant-pack-v2.ts',
  'src/modules/deck-analysis/04-report/report-compose-v2.ts',
  'src/modules/deck-analysis/04-report/report-enrichers-v2.ts',
  'src/modules/deck-analysis/04-report/reusable-workflow-v1.ts',
  'src/modules/deck-analysis/04-report/version-diff-v2.ts',
  'src/modules/deck-analysis/04-report/workflow-v2.ts',
]);

const MAX_DIRECT_MODULE_FILES = 25;
const AUTO_BEGIN = '<!-- BEGIN:AUTO-INVENTORY -->';
const AUTO_END = '<!-- END:AUTO-INVENTORY -->';

const errors = [];

// Determine gitignored paths so public IMPLEMENTATION.md never lists private ignored files
function getIgnoredSet(paths) {
  const ignored = new Set();
  if (!paths.length) return ignored;
  try {
    const out = execFileSync('git', ['check-ignore', '--stdin'], {
      cwd: root,
      input: paths.join('\n') + '\n',
      encoding: 'utf8',
    });
    for (const line of out.split(/\r?\n/)) {
      if (line.trim()) ignored.add(line.trim());
    }
  } catch (err) {
    // Exit status 1 means none of the paths are ignored; stdout still holds any matches
    if (err && typeof err.stdout === 'string') {
      for (const line of err.stdout.split(/\r?\n/)) {
        if (line.trim()) ignored.add(line.trim());
      }
    }
  }
  return ignored;
}

const ignoredMapPaths = getIgnoredSet(manifest.files.map((f) => f.path));

// 1. Enum validation + placement hygiene
const moduleNonTestFiles = [];
const mappedPaths = new Set();

for (const entry of manifest.files) {
  mappedPaths.add(entry.path);
  if (!ALLOWED_PLACEMENTS.has(entry.placement)) {
    errors.push(`Invalid placement "${entry.placement}" for ${entry.path}`);
  }
  if (!ALLOWED_ROLES.has(entry.role)) {
    errors.push(`Invalid role "${entry.role}" for ${entry.path}`);
  }
  if (entry.path.startsWith('src/modules/')) {
    if (/\.test\.tsx?$/.test(entry.path) && !entry.path.includes('/__tests__/')) {
      errors.push(`Module test must live inside __tests__/: ${entry.path}`);
    }
    if (
      entry.path.startsWith('src/modules/deck-analysis/') &&
      entry.path.endsWith('-fixture.json') &&
      !entry.path.includes('/__fixtures__/')
    ) {
      errors.push(`Analysis fixture must live inside __fixtures__/: ${entry.path}`);
    }
    if (/\.(ts|tsx)$/.test(entry.path) && !/\.test\.tsx?$/.test(entry.path)) {
      moduleNonTestFiles.push(entry.path);
      if (/-v\d+\.tsx?$/.test(entry.path) && !VERSIONED_MODULE_WHITELIST.has(entry.path)) {
        errors.push(
          `Unapproved version-suffixed file "${entry.path}" (update existing module or add explicit whitelist entry)`,
        );
      }
    }
  }
}

// 2. Directory file density in src/modules/ (non-test, non-fixture)
const dirCounts = new Map();
for (const filePath of moduleNonTestFiles) {
  const dir = path.posix.dirname(filePath);
  if (dir.endsWith('/__tests__') || dir.endsWith('/__fixtures__')) continue;
  dirCounts.set(dir, (dirCounts.get(dir) || 0) + 1);
}
for (const [dir, count] of dirCounts) {
  if (count > MAX_DIRECT_MODULE_FILES) {
    errors.push(
      `Directory "${dir}" has ${count} direct source files (limit: ${MAX_DIRECT_MODULE_FILES}); split into cohesive subdomains`,
    );
  }
}

// 3. Parse static imports for boundary & runtime-cycle checks on src/modules/
function resolveModuleTarget(fromFile, spec) {
  let base;
  if (spec.startsWith('@/')) base = 'src/' + spec.slice(2);
  else if (spec.startsWith('.')) {
    base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  } else {
    return null;
  }
  const candidates = [
    base,
    base + '.ts',
    base + '.tsx',
    base + '/index.ts',
    base + '/index.tsx',
  ];
  for (const c of candidates) {
    const full = path.join(root, c);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return c;
  }
  return null;
}

const stmtRe = /^(import|export)\s+(type\s+)?([\s\S]*?)from\s+['"]([^'"]+)['"]/gm;
const runtimeGraph = new Map();

for (const filePath of moduleNonTestFiles) {
  const fullPath = path.join(root, filePath);
  if (!fs.existsSync(fullPath)) continue;
  const content = fs.readFileSync(fullPath, 'utf8');
  const runtimeTargets = new Set();
  let match;

  while ((match = stmtRe.exec(content)) !== null) {
    const isTypeStmt = Boolean(match[2]);
    const specifiers = match[3].trim();
    const target = resolveModuleTarget(filePath, match[4]);
    if (!target) continue;

    let isAllType = isTypeStmt;
    if (!isAllType && specifiers.startsWith('{') && specifiers.endsWith('}')) {
      const items = specifiers
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0 && items.every((s) => s.startsWith('type '))) {
        isAllType = true;
      }
    }
    if (!isAllType) runtimeTargets.add(target);

    // Boundary A: data-foundation must not depend on deck-management, deck-analysis, or assistant
    if (
      filePath.startsWith('src/modules/data-foundation/') &&
      (target.startsWith('src/modules/deck-management/') ||
        target.startsWith('src/modules/deck-analysis/') ||
        target.startsWith('src/modules/assistant/'))
    ) {
      errors.push(`Foundation layer inversion: ${filePath} -> ${target}`);
    }

    // Boundary B: strict M1 -> M2 -> M3 -> M4 analysis pipeline direction
    const fromStage = filePath.match(/^src\/modules\/deck-analysis\/(0[1-4]-[^/]+)\//)?.[1];
    const toStage = target.match(/^src\/modules\/deck-analysis\/(0[1-4]-[^/]+)\//)?.[1];
    if (fromStage && toStage && STAGE_ORDER[toStage] > STAGE_ORDER[fromStage]) {
      errors.push(`Reverse pipeline dependency: ${filePath} (${fromStage}) -> ${target} (${toStage})`);
    }

    // Boundary C: strict acyclic subdomain layering inside 03-review-and-evaluation
    const fromSub = filePath.match(
      /^src\/modules\/deck-analysis\/03-review-and-evaluation\/(kernel|audit|roles|access|feasibility|evaluation)\//,
    )?.[1];
    const toSub = target.match(
      /^src\/modules\/deck-analysis\/03-review-and-evaluation\/(kernel|audit|roles|access|feasibility|evaluation)\//,
    )?.[1];
    if (fromSub && toSub && M3_SUBDOMAIN_ORDER[toSub] > M3_SUBDOMAIN_ORDER[fromSub]) {
      errors.push(
        `Reverse M3 subdomain dependency: ${filePath} (${fromSub}) -> ${target} (${toSub})`,
      );
    }
  }
  runtimeGraph.set(filePath, runtimeTargets);

  // Boundary D: CR-IR single-source-of-truth guardrails — prevent re-introducing scattered rules regexes/hardcoding outside cr-rules/
  if (!filePath.startsWith('src/modules/data-foundation/cr-rules/')) {
    if (/\bUTILITY_TAPPED_LAND_RX\b/.test(content)) {
      errors.push(
        `CR-IR guardrail violation in ${filePath}: do not re-introduce UTILITY_TAPPED_LAND_RX; use classifyLandTempoRole / isUtilityAlwaysTappedLand from src/modules/data-foundation/cr-rules/`,
      );
    }
    if (/\bgateLandCount\b/.test(content)) {
      errors.push(
        `CR-IR guardrail violation in ${filePath}: do not hardcode gateLandCount; use detectActiveLandSubtypeThemes from src/modules/data-foundation/cr-rules/`,
      );
    }
    if (/A deck can have up to [^\n]+ cards named/i.test(content)) {
      errors.push(
        `CR-IR guardrail violation in ${filePath}: duplicate Commander copy-limit regex; use getCommanderCopyLimit from src/modules/data-foundation/cr-rules/`,
      );
    }
    if (/\bconst\s+SELF_FREE_ALT_COST_RX\s*=/.test(content)) {
      errors.push(
        `CR-IR guardrail violation in ${filePath}: duplicate SELF_FREE_ALT_COST_RX definition; import from src/modules/data-foundation/cr-rules/`,
      );
    }
  }
}

// 4. Zero runtime circular dependencies inside src/modules/
const color = new Map();
const stack = [];
const cycles = [];
const moduleFileSet = new Set(moduleNonTestFiles);

function dfs(u) {
  color.set(u, 1);
  stack.push(u);
  for (const v of runtimeGraph.get(u) || []) {
    if (!moduleFileSet.has(v)) continue;
    if (color.get(v) === 1) {
      cycles.push(stack.slice(stack.indexOf(v)).concat(v));
    } else if (!color.has(v)) {
      dfs(v);
    }
  }
  stack.pop();
  color.set(u, 2);
}

for (const f of moduleNonTestFiles) {
  if (!color.has(f)) dfs(f);
}
for (const cycle of cycles) {
  errors.push(`Runtime circular dependency: ${cycle.join(' -> ')}`);
}

// 5. IMPLEMENTATION.md single-source-of-truth inventory sync / verification
function buildAutoInventoryBlock(docRelPath, entries) {
  const docDir = path.posix.dirname(docRelPath);
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  const lines = [
    AUTO_BEGIN,
    '## 模块全量实现清单（由 `config/implementation-map.json` 自动同步）',
    '',
  ];
  if (sorted.length === 0) {
    lines.push('_当前无已登记的公开实现源码（见项目结构说明）。_');
  } else {
    lines.push('| 文件 | 角色 | 放置分类 |');
    lines.push('|---|---|---|');
    for (const item of sorted) {
      const relLink = path.posix.relative(docDir, item.path);
      lines.push(`| [${item.path}](${relLink}) | \`${item.role}\` | \`${item.placement}\` |`);
    }
  }
  lines.push(AUTO_END);
  return lines.join('\n');
}

let syncedDocs = 0;
for (const [moduleId, moduleInfo] of Object.entries(manifest.modules)) {
  const docRel = moduleInfo.documentation;
  const docFull = path.join(root, docRel);
  const publicEntries = manifest.files.filter(
    (f) => f.moduleId === moduleId && !ignoredMapPaths.has(f.path),
  );
  const expectedBlock = buildAutoInventoryBlock(docRel, publicEntries);
  const current = fs.readFileSync(docFull, 'utf8');

  if (syncMode) {
    let next;
    const blockRe = new RegExp(
      `${AUTO_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${AUTO_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    );
    if (blockRe.test(current)) {
      next = current.replace(blockRe, expectedBlock);
    } else {
      // Preserve existing narrative while replacing stale hand-maintained top table if present, or append cleanly
      next = current.trimEnd() + '\n\n' + expectedBlock + '\n';
    }
    if (next !== current) {
      fs.writeFileSync(docFull, next, 'utf8');
      syncedDocs++;
    }
  } else {
    if (!current.includes(AUTO_BEGIN) || !current.includes(AUTO_END)) {
      errors.push(
        `Missing auto-synced inventory block in ${docRel} (run "npm run structure:sync-docs")`,
      );
    } else {
      const start = current.indexOf(AUTO_BEGIN);
      const end = current.indexOf(AUTO_END) + AUTO_END.length;
      const actualBlock = current.slice(start, end).replace(/\r\n/g, '\n');
      if (actualBlock !== expectedBlock) {
        errors.push(
          `Out-of-sync module inventory in ${docRel} (run "npm run structure:sync-docs")`,
        );
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`Architecture check failed with ${errors.length} issue(s):`);
  for (const err of errors) console.error('  - ' + err);
  process.exit(1);
}

process.stdout.write(
  JSON.stringify({
    status: 'passed',
    mode: syncMode ? 'sync' : 'verify',
    checkedModuleFiles: moduleNonTestFiles.length,
    maxDirDensity: Math.max(0, ...dirCounts.values()),
    runtimeCycles: 0,
    syncedDocs,
  }) + '\n',
);
