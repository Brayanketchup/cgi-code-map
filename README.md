# cgi-code-map

[![tests](https://github.com/Brayanketchup/cgi-code-map/actions/workflows/tests.yml/badge.svg)](https://github.com/Brayanketchup/cgi-code-map/actions/workflows/tests.yml)

**Index a legacy Perl CGI codebase into three files you can grep.** Where is this sub defined? Which code answers this URL? Who writes to this table? `cgimap` answers from a lookup file instead of a search through every site. Node 20+, no dependencies.

I built the first version at work for a large old codebase where the same file name exists in several sites. It serves people with `grep` and AI coding assistants, which can look up a line instead of reading whole files. This is the generic public version, rewritten without the external indexer the first one needed.

```bash
git clone https://github.com/Brayanketchup/cgi-code-map.git
node cgi-code-map/cgimap.js path/to/sites --out path/to/code-map
```

| File | One row per | Columns |
|---|---|---|
| `symbols.tsv` | Perl sub or package, JavaScript function, class or method | `name file line kind` |
| `routes.tsv` | URL test (`$ENV{REQUEST_URI} =~ /.../`) or action test (`$action eq '...'`) | `file line type pattern handler` |
| `tables.tsv` | Database table used in a file | `table file reads writes` |

```bash
grep -P '^cart_totals\t' code-map/symbols.tsv     # where is it defined
grep 'orders/list' code-map/routes.tsv            # what answers this URL
grep -P '^orders\t' code-map/tables.tsv           # who uses the table, writers first
```

## Options

| Option | Meaning |
|---|---|
| `--out <folder>` | Where the map goes (default `./code-map`). It must be outside the repo, so the map can't be uploaded with the site |
| `--tables <file>` | One table name per line. Only those are listed, and lower-case SQL counts too |
| `--skip <a,b>` | More folders to leave out. `.git`, `node_modules` and `vendor` always are |

Get a table list with `SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE()`.

## How it reads code

It matches patterns line by line; it is not a parser. Subs in comments, POD and after `__END__` are ignored, and `FOR UPDATE` or `ON DUPLICATE KEY UPDATE` are not counted as writes to a table. It will miss names built at run time, SQL with a variable table name, and heavily minified scripts. Treat a row as a place to look, not as proof.

It only reads the repo.

Related: [cgi-test-runner](https://github.com/Brayanketchup/cgi-test-runner) syntax-checks and unit-tests the same kind of codebase.

## License

MIT
