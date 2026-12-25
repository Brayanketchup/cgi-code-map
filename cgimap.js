#!/usr/bin/env node
// cgimap <repo> [--out <folder>] [--tables <file>] [--skip <folder,...>]
// Reads the repo only. The output folder must be outside it, so the map can't be deployed with the site.
'use strict';
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');
const scan = require('./scan');

const USAGE = `Usage: cgimap <repo> [--out <folder>] [--tables <file>] [--skip <name,name>]

  --out      where the map goes (default: ./code-map); must be outside the repo
  --tables   a text file with one table name per line; only those are listed
  --skip     more folder names to leave out (.git, node_modules and vendor always are)`;

const PERL = new Set(['.cgi', '.pl', '.pm']);

function fail(message) {
  console.error(message);
  process.exit(2);
}

function walk(dir, skip, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!skip.has(e.name)) walk(full, skip, out);
    } else if (e.isFile()) out.push(full);
  }
  return out;
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

function build(repo, known, skip) {
  const symbols = [];
  const routes = [];
  const tables = [];
  const count = { perl: 0, js: 0, sql: 0 };
  for (const file of walk(repo, skip).sort()) {
    const ext = path.extname(file).toLowerCase();
    const rel = path.relative(repo, file).split(path.sep).join('/');
    const kind = PERL.has(ext) ? 'perl' : ext === '.js' && !/\.min\.js$/i.test(file) ? 'js' : ext === '.sql' ? 'sql' : null;
    if (!kind) continue;
    count[kind]++;
    // latin1 never fails, and old sites are often not UTF-8. Names and SQL keywords are ASCII either way.
    const text = fs.readFileSync(file, 'latin1');
    if (kind === 'js') {
      for (const [name, line, what] of scan.jsSymbols(scan.jsCode(text))) symbols.push([name, rel, line, what]);
      continue;
    }
    let sql = text;
    if (kind === 'perl') {
      const lines = scan.perlCode(text);
      for (const [name, line, what] of scan.perlSymbols(lines)) symbols.push([name, rel, line, what]);
      for (const [line, type, pattern, handler] of scan.perlRoutes(lines)) routes.push([rel, line, type, pattern, handler]);
      sql = lines.join('\n');
    }
    for (const [table, use] of scan.tableUse(sql, known)) tables.push([table, rel, use.reads, use.writes]);
  }
  const by = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  symbols.sort((a, b) => by(a[0], b[0]) || by(a[1], b[1]) || a[2] - b[2]);
  tables.sort((a, b) => by(a[0], b[0]) || b[3] - a[3] || b[2] - a[2] || by(a[1], b[1]));
  return { symbols, routes, tables, count };
}

function write(out, name, header, rows) {
  const clean = (v) => String(v).replace(/[\t\r\n]+/g, ' ');
  const dest = path.join(out, name);
  fs.writeFileSync(dest + '.tmp', [header, ...rows].map((r) => r.map(clean).join('\t')).join('\n') + '\n', 'latin1');
  fs.renameSync(dest + '.tmp', dest);
}

function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, tables: { type: 'string' }, skip: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  } catch (e) { fail(`${e.message}\n\n${USAGE}`); }
  const { values, positionals } = args;
  if (values.help) return console.log(USAGE);
  if (positionals.length !== 1) fail(USAGE);
  if (!fs.existsSync(positionals[0]) || !fs.statSync(positionals[0]).isDirectory()) fail(`Not a folder: ${positionals[0]}`);
  const repo = fs.realpathSync(positionals[0]);
  const out = path.resolve(values.out || 'code-map');
  if (isInside(repo, out)) fail(`The output folder ${out} is inside the repo. Pass --out <a folder outside it>.`);
  let known = null;
  if (values.tables) {
    if (!fs.existsSync(values.tables)) fail(`Table list not found: ${values.tables}`);
    known = new Set(fs.readFileSync(values.tables, 'utf8').split(/\r?\n/).map((s) => s.trim().toLowerCase()).filter(Boolean));
  }
  const skip = new Set(['.git', 'node_modules', 'vendor', ...(values.skip || '').split(',').map((s) => s.trim()).filter(Boolean)]);
  const map = build(repo, known, skip);
  fs.mkdirSync(out, { recursive: true });
  write(out, 'symbols.tsv', ['name', 'file', 'line', 'kind'], map.symbols);
  write(out, 'routes.tsv', ['file', 'line', 'type', 'pattern', 'handler'], map.routes);
  write(out, 'tables.tsv', ['table', 'file', 'reads', 'writes'], map.tables);
  console.log(`${map.count.perl} perl, ${map.count.js} js, ${map.count.sql} sql files -> ${out}`);
  console.log(`symbols.tsv ${map.symbols.length} rows, routes.tsv ${map.routes.length}, tables.tsv ${map.tables.length}`);
}

if (require.main === module) main();
module.exports = { build, isInside };
