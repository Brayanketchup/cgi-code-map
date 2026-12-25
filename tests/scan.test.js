'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const scan = require('../scan');

const perl = (text) => scan.perlCode(text);
const use = (text, known) => Object.fromEntries(scan.tableUse(text, known));

test('perl subs and packages, not the ones in comments, POD or after __END__', () => {
  const rows = scan.perlSymbols(perl('package Shop::Cart;\n# sub old {\nsub total {\n}\n=pod\n\nsub in_doc {\n\n=cut\nsub  add_item\n{\n}\n__END__\nsub gone {'));
  assert.deepEqual(rows, [['Shop::Cart', 1, 'package'], ['total', 3, 'sub'], ['add_item', 10, 'sub']]);
});

test('javascript functions, assigned functions, arrows, classes and methods', () => {
  const js = '/* function no() {} */\nfunction a(x) {}\nCart.add = function (x) {}\nconst b = async (x) => x;\nclass C {\n  run(x) {\n    if (x) {\n    }\n  }\n}\n// function no2() {}\n/*\nfunction no3() {}\n*/';
  assert.deepEqual(scan.jsSymbols(scan.jsCode(js)).map((r) => [r[0], r[2]]),
    [['a', 'function'], ['Cart.add', 'function'], ['b', 'function'], ['C', 'class'], ['run', 'method']]);
});

test('url and action routes with what they call', () => {
  const rows = scan.perlRoutes(perl([
    "if ($ENV{REQUEST_URI} =~ /\\/orders\\/list/) {", '  show_orders($dbh);', '}',
    "elsif ($ENV{'REQUEST_URI'} =~ m{^/admin}) {", "  require 'admin.cgi';", "  print_page('admin.html');", '}',
    "elsif ($in{action} eq 'save') {", '  print "ok";', '}',
    "my $label = $action eq 'x';"].join('\n')));
  assert.deepEqual(rows, [
    [1, 'uri', '/orders/list', 'show_orders'],
    [4, 'uri', '^/admin', 'require admin.cgi ; template admin.html ; print_page'],
    [8, 'action', 'save', 'inline'],
  ]);
});

test('table reads and writes', () => {
  const sql = 'SELECT * FROM orders o JOIN `shop`.`users` u; INSERT IGNORE INTO orders VALUES (1); UPDATE orders o SET a=1; DELETE FROM carts;';
  assert.deepEqual(use(sql), { orders: { reads: 1, writes: 2 }, carts: { reads: 0, writes: 1 }, users: { reads: 1, writes: 0 } });
});

test('things that look like writes and are not', () => {
  assert.deepEqual(use('SELECT 1 FROM t FOR UPDATE'), { t: { reads: 1, writes: 0 } });
  assert.deepEqual(use('INSERT INTO t VALUES (1) ON DUPLICATE KEY UPDATE n = 2'), { t: { reads: 0, writes: 1 } });
  assert.deepEqual(use('update the list from the server'), {});
});

test('a table list limits the names and allows lower-case sql', () => {
  assert.deepEqual(use('select * from Orders join other', new Set(['orders'])), { Orders: { reads: 1, writes: 0 } });
});

test('the command writes the map outside the repo and refuses inside', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cgimap-')));
  const repo = path.join(tmp, 'site');
  fs.mkdirSync(path.join(repo, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'a.cgi'), "sub hello {\n  $dbh->do('DELETE FROM logs');\n}\n");
  fs.writeFileSync(path.join(repo, 'node_modules', 'b.js'), 'function no() {}');
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'cgimap.js'), ...args], { cwd: tmp, encoding: 'utf8' });
  try {
    assert.equal(run(repo, '--out', path.join(repo, 'map')).status, 2);
    assert.equal(run('missing').status, 2);
    const ok = run('site', '--out', '..map');
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(fs.readFileSync(path.join(tmp, '..map', 'symbols.tsv'), 'utf8'), 'name\tfile\tline\tkind\nhello\ta.cgi\t1\tsub\n');
    assert.match(fs.readFileSync(path.join(tmp, '..map', 'tables.tsv'), 'utf8'), /logs\ta\.cgi\t0\t1/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
