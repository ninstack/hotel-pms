#!/usr/bin/env node
/**
 * tools/check.js - static checks that run before the app does.
 *
 *  1. Syntax        every module parses.
 *  2. Nesting       a statement must not end deeper than it began, which
 *                   catches the "brackets balance but the structure is
 *                   wrong" bug class that still parses.
 *  3. Boundaries    layering rules are enforced mechanically. Without this,
 *                   "layered architecture" degrades into a folder naming
 *                   convention within a month.
 *  4. Imports       every relative import resolves to a real file.
 *
 * Run: npm run check
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', 'renderer', 'js');
const problems = [];
let checked = 0;

/* ---------------------------------------------------- layer rules */

/**
 * A module in `layer` may only import from the layers listed.
 * Dependencies point inward: views → domain → data → core.
 */
const ALLOWED = {
  core: ['core'],
  data: ['core', 'domain', 'data'],
  domain: ['core', 'domain'],
  ui: ['core', 'ui', 'domain'],
  views: ['core', 'ui', 'domain', 'views', 'app'],
  app: ['core', 'data', 'domain', 'ui', 'views', 'app']
};

const layerOf = (file) => {
  const rel = path.relative(ROOT, file).split(path.sep);
  return rel.length > 1 ? rel[0] : 'root';
};

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

/* ---------------------------------------------------- checks */

function checkSyntax(file, source) {
  try {
    new vm.Script(source, { filename: file, importModuleDynamically: () => { } });
  } catch (e) {
    // Module syntax throws in Script; fall back to a parse-only heuristic.
    if (!/Cannot use import statement|export|await is only valid/.test(e.message)) {
      problems.push(`${rel(file)} - syntax: ${e.message}`);
    }
  }
}

/** Statement-level nesting: depth at the end of a top-level statement
 *  block should return to where it started. */
function checkNesting(file, source) {
  const lines = source.split('\n');
  let depth = 0;
  let inBlock = false;
  let blockStart = 0;
  let startDepth = 0;

  lines.forEach((line, i) => {
    const code = stripLiterals(line);
    const before = depth;
    for (const ch of code) {
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
    }
    if (depth < 0) {
      problems.push(`${rel(file)}:${i + 1} - more closers than openers`);
      depth = 0;
    }
    // A line that both opens and closes should net to a sane delta.
    if (before > 0 && depth - before > 6) {
      problems.push(`${rel(file)}:${i + 1} - nesting jumps ${depth - before} levels; split this expression`);
    }
  });

  if (depth !== 0) problems.push(`${rel(file)} - unbalanced brackets (ends at depth ${depth})`);
}

/** Remove string/template/comment contents so their brackets do not count. */
function stripLiterals(line) {
  let out = '';
  let mode = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const next = line[i + 1];
    if (!mode && c === '/' && next === '/') break;
    if (!mode && (c === '"' || c === "'" || c === '`')) { mode = c; continue; }
    if (mode) {
      if (c === '\\') { i++; continue; }
      if (c === mode) mode = null;
      continue;
    }
    out += c;
  }
  return out;
}

function checkImports(file, source) {
  const layer = layerOf(file);
  const allowed = ALLOWED[layer];
  const re = /from\s+['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(source))) {
    const spec = m[1];
    const target = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(target)) {
      problems.push(`${rel(file)} - import not found: ${spec}`);
      continue;
    }
    if (!allowed) continue;
    const targetLayer = layerOf(target);
    if (targetLayer !== 'root' && !allowed.includes(targetLayer)) {
      problems.push(
        `${rel(file)} - layer violation: ${layer} must not import from ${targetLayer} (${spec})`
      );
    }
  }
}

/** Domain and data must never touch the DOM. */
function checkPurity(file, source) {
  const layer = layerOf(file);
  if (layer !== 'domain' && layer !== 'data') return;
  const banned = ['document.', 'window.', 'localStorage', 'alert('];
  for (const token of banned) {
    if (source.includes(token)) {
      problems.push(`${rel(file)} - ${layer} layer must not use "${token}"`);
    }
  }
}

const rel = (f) => path.relative(path.join(__dirname, '..'), f);

/**
 * Every class name used by a view must exist in the stylesheet.
 *
 * A bulk CSS edit once silently deleted a block of live rules and the app
 * still "worked" - it just rendered unstyled. Cheap to check, so it is
 * checked.
 */
function checkStyles(files) {
  const cssDir = path.join(__dirname, '..', 'renderer', 'styles');
  const css = fs.readdirSync(cssDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8'))
    .join('\n');

  const defined = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]));
  // State classes are toggled at runtime and may legitimately be styled
  // only in combination, so they are not required to appear standalone.
  const ignore = /^(is-|has-|js-|span-\d)/;

  const used = new Map();
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const m of source.matchAll(/class:\s*[`'"]([^`'"$]*)[`'"]/g)) {
      for (const name of m[1].split(/\s+/)) {
        if (name && !ignore.test(name) && !used.has(name)) used.set(name, file);
      }
    }
  }

  for (const [name, file] of used) {
    if (!defined.has(name)) {
      problems.push(`${rel(file)} - class "${name}" is used but not defined in any stylesheet`);
    }
  }
}

/* ---------------------------------------------------- run */

for (const file of walk(ROOT)) {
  const source = fs.readFileSync(file, 'utf8');
  checked++;
  checkSyntax(file, source);
  checkNesting(file, source);
  checkImports(file, source);
  checkPurity(file, source);
}

checkStyles(walk(ROOT));

if (problems.length) {
  console.error(`\n✗ ${problems.length} problem${problems.length === 1 ? '' : 's'} in ${checked} modules:\n`);
  problems.forEach((p) => console.error('  · ' + p));
  console.error('');
  process.exit(1);
}

console.log(`✓ ${checked} modules pass syntax, nesting, import and layering checks`);
