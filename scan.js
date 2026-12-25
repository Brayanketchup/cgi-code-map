// Pure text scanners: a file's text in, rows out. No file access here.
'use strict';

const IDENT = '[A-Za-z_]\\w*';

/** Perl text with POD, everything after __END__ and full-line comments blanked. Line numbers stay the same. */
function perlCode(text) {
  let pod = false;
  let ended = false;
  return text.split(/\r?\n/).map((line) => {
    if (ended) return '';
    if (/^=[a-zA-Z]/.test(line)) { pod = !/^=cut\b/.test(line); return ''; }
    if (pod) return '';
    if (/^__(END|DATA)__\s*$/.test(line)) { ended = true; return ''; }
    return /^\s*#/.test(line) ? '' : line;
  });
}

/** JavaScript lines with block comments and full-line comments blanked. Strings holding a comment opener are left alone. */
function jsCode(text) {
  let inside = false;
  return text.split(/\r?\n/).map((line) => {
    if (inside) {
      const end = line.indexOf('*/');
      if (end < 0) return '';
      inside = false;
      return line.slice(end + 2);
    }
    if (/^\s*\/\//.test(line)) return '';
    const start = line.search(/^\s*\/\*/);
    if (start < 0) return line;
    const end = line.indexOf('*/', line.indexOf('/*') + 2);
    if (end >= 0) return line.slice(end + 2);
    inside = true;
    return '';
  });
}

/** [name, line, kind] for each Perl package and sub. */
function perlSymbols(lines) {
  const rows = [];
  lines.forEach((line, i) => {
    let m = /^\s*package\s+([\w:]+)/.exec(line);
    if (m) rows.push([m[1], i + 1, 'package']);
    m = /^\s*sub\s+([\w:]+)/.exec(line);
    if (m) rows.push([m[1], i + 1, 'sub']);
  });
  return rows;
}

const JS_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with', 'constructor']);

/** [name, line, kind] for each named JavaScript function, class and method. */
function jsSymbols(lines) {
  const rows = [];
  const patterns = [
    [/\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g, 'function'],
    [/([A-Za-z_$][\w$.]*)\s*[=:]\s*(?:async\s+)?function\b\s*\*?\s*\(/g, 'function'],
    [/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>/g, 'function'],
    [/^\s*(?:export\s+(?:default\s+)?)?class\s+([A-Za-z_$][\w$]*)/g, 'class'],
    [/^\s+(?:static\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*\{\s*$/g, 'method'],
  ];
  lines.forEach((line, i) => {
    for (const [re, kind] of patterns) {
      for (const m of line.matchAll(re)) if (!JS_KEYWORDS.has(m[1])) rows.push([m[1], i + 1, kind]);
    }
  });
  return rows;
}

const URI_RE = /(?:REQUEST_URI|PATH_INFO|SCRIPT_NAME)['"]?\s*\}\s*=~\s*(?:m\s*)?(?:\/((?:\\.|[^/\\])*)\/|!((?:\\.|[^!\\])*)!|\{([^}]*)\}|#([^#]*)#|\|([^|]*)\|)/;
const ACTION_RE = /(?:\{\s*['"]?(?:action|act|cmd|mode|do)['"]?\s*\}|param\(\s*['"](?:action|act|cmd|mode|do)['"]\s*\)|\$(?:action|act|cmd|mode))\s*eq\s*['"]([^'"]+)['"]/;
const NOT_HANDLERS = new Set(('and or not if elsif else unless while until for foreach return my our local sub qw print printf sprintf defined exists '
  + 'delete scalar keys values each push pop shift unshift splice join split map grep sort reverse lc uc lcfirst ucfirst length substr index die warn '
  + 'eval ref bless int abs open close binmode chomp exit require use do param encode_json decode_json').split(' '));

/** Which subs, files or templates the block after a route uses: up to three, or "inline". */
function handlerFor(lines, start, column) {
  const found = [];
  const add = (name) => { if (!found.includes(name)) found.push(name); };
  for (let i = start; i < Math.min(lines.length, start + 10) && found.length < 3; i++) {
    const line = i === start ? lines[i].slice(column) : lines[i];
    if (i > start && /^\s*\}?\s*(elsif|else)\b/.test(line)) break;
    for (const m of line.matchAll(/\brequire\s+["']([^"']+)["']/g)) add('require ' + m[1].replace(/^\$\w+\//, ''));
    for (const m of line.matchAll(/["']([^"']+\.(?:html?|tmpl|tt))["']/g)) add('template ' + m[1].replace(/^\$\w+\//, ''));
    for (const m of line.matchAll(new RegExp(`(?<![\\w$@%>{'"])&?(${IDENT}(?:::\\w+)*)\\s*\\(`, 'g'))) {
      if (!NOT_HANDLERS.has(m[1])) add(m[1]);
    }
    // A block that closes on its own line ends the route.
    if (i > start && /^\s*\}\s*$/.test(line)) break;
  }
  return found.slice(0, 3).join(' ; ') || 'inline';
}

/** [line, type, pattern, handler] for each URL test and action test. */
function perlRoutes(lines) {
  const rows = [];
  lines.forEach((line, i) => {
    let m = URI_RE.exec(line);
    if (m) {
      const pattern = m.slice(1).find((p) => p !== undefined).replace(/\\\//g, '/');
      rows.push([i + 1, 'uri', pattern, handlerFor(lines, i, m.index + m[0].length)]);
      return;
    }
    m = ACTION_RE.exec(line);
    if (m && /\b(if|elsif|unless)\b|&&|\|\||\?/.test(line)) {
      rows.push([i + 1, 'action', m[1], handlerFor(lines, i, m.index + m[0].length)]);
    }
  });
  return rows;
}

const NAME = '(?:`?\\w+`?\\s*\\.\\s*)?`?([A-Za-z_]\\w*)`?';
const WRITES = [
  new RegExp(`\\b(?:INSERT(?:\\s+(?:IGNORE|DELAYED|LOW_PRIORITY|HIGH_PRIORITY))*|REPLACE)\\s+INTO\\s+${NAME}`, 'gi'),
  new RegExp(`\\bDELETE\\s+FROM\\s+${NAME}`, 'gi'),
  // The SET keeps "FOR UPDATE", "ON DUPLICATE KEY UPDATE col = ..." and plain English out.
  new RegExp(`\\bUPDATE\\s+(?:IGNORE\\s+)?${NAME}(?:\\s+(?:AS\\s+)?\\w+)?\\s+SET\\b`, 'gi'),
];
const READS = new RegExp(`\\b(?:FROM|JOIN)\\s+${NAME}`, 'g');
const DELETE_BEFORE = /\bDELETE\s+$/i;
const NOT_TABLES = new Set(['select', 'dual', 'set', 'where', 'the', 'a', 'an', 'this', 'that']);

/** Map table -> {reads, writes}. With `known` (lower-case names) only those tables count.
 *  Reads need FROM/JOIN in capitals unless `known` is given: "from the list" is in every comment. */
function tableUse(text, known) {
  const out = new Map();
  const add = (name, key) => {
    const low = name.toLowerCase();
    if (known ? !known.has(low) : NOT_TABLES.has(low)) return;
    if (!out.has(name)) out.set(name, { reads: 0, writes: 0 });
    out.get(name)[key]++;
  };
  for (const re of WRITES) for (const m of text.matchAll(re)) add(m[1], 'writes');
  const reads = known ? new RegExp(READS.source, 'gi') : READS;
  for (const m of text.matchAll(reads)) if (!DELETE_BEFORE.test(text.slice(Math.max(0, m.index - 20), m.index))) add(m[1], 'reads');
  return out;
}

module.exports = { perlCode, jsCode, perlSymbols, jsSymbols, perlRoutes, tableUse };
