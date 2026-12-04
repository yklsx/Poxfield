import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'config/implementation-map.json'), 'utf8'));
// Tracked sources must be assigned. Explicitly registered local additions can be
// checked before staging; other local files (private tools, notes) stay outside scope.
const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
  .split('\n').filter(Boolean);
const scopeSet = manifest.scopes.map((scope) => scope.replace(/\/$/, '') + '/');
const actual = new Set(tracked.filter((filename) => scopeSet.some((scope) => filename.startsWith(scope))));
const declared = new Set();
let localAdditions = 0;
for (const entry of manifest.files) {
  if (declared.has(entry.path)) throw new Error(`Duplicate implementation entry: ${entry.path}`);
  declared.add(entry.path);
  if (!manifest.modules[entry.moduleId]) throw new Error(`Unknown module owner: ${entry.path}`);
  const destination = path.resolve(root, entry.path);
  if (!destination.startsWith(root + path.sep)) throw new Error(`Path outside the project: ${entry.path}`);
  if (!fs.existsSync(destination) || !fs.statSync(destination).isFile()) throw new Error(`Missing or moved implementation: ${entry.path}`);
  if (!actual.has(entry.path)) {
    if (!scopeSet.some((scope) => entry.path.startsWith(scope))) throw new Error(`Implementation outside declared scopes: ${entry.path}`);
    actual.add(entry.path);
    localAdditions++;
  }
}
const unassigned = [...actual].filter((filename) => !declared.has(filename));
if (unassigned.length) throw new Error(`Assign these files to modules:\n${unassigned.join('\n')}`);
for (const moduleEntry of Object.values(manifest.modules)) {
  if (!fs.existsSync(path.join(root, moduleEntry.documentation))) throw new Error(`Missing module inventory: ${moduleEntry.documentation}`);
}
for (const entry of manifest.compatibilityExports) {
  const text = fs.readFileSync(path.join(root, entry.from), 'utf8');
  const specifier = '@/' + entry.to.slice(4).replace(/\.(ts|tsx)$/, '');
  if (!text.includes(`export * from ${JSON.stringify(specifier)}`)) throw new Error(`Invalid compatibility export: ${entry.from}`);
  if (!fs.existsSync(path.join(root, entry.to))) throw new Error(`Missing compatibility target: ${entry.to}`);
}
process.stdout.write(JSON.stringify({ status: 'passed', files: declared.size, localAdditions, modules: Object.keys(manifest.modules).length,
  compatibilityExports: manifest.compatibilityExports.length }) + '\n');
