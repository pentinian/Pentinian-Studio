#!/usr/bin/env bash
# Rehearse walker.sql and its rollback on a throwaway local Postgres. Never the live one.
#   bash docs/proof/walker-local/run.sh
# Needs Homebrew postgres binaries. Makes a cluster in $TMPDIR, prints the catalog
# diffs and what walker, David and Pen read, then deletes the cluster.
set -euo pipefail
export LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8
H="$(cd "$(dirname "$0")" && pwd)"; S="$H/../../../supabase"
D="$(mktemp -d)"; PORT=54329
initdb -D "$D" -U postgres --auth=trust >/dev/null
pg_ctl -D "$D" -o "-p $PORT -k $D -c listen_addresses=''" -l "$D/log" start >/dev/null; sleep 2
trap 'pg_ctl -D "$D" stop -m fast >/dev/null; rm -rf "$D"' EXIT
P="psql -h $D -p $PORT -U postgres -q -d t"
psql -h "$D" -p $PORT -U postgres -qc "create database t"
$P -f "$H/stub.sql" >/dev/null
for f in schema rls worklog notes voice console-pipeline brand-feedback brand-feedback-fix console shots-gate links gap-label link-projects health correspondence mail-read access-requests brain window; do
  $P -f "$S/$f.sql" >/dev/null 2>&1 || true
done
$P -At -F' | ' -f "$S/walker-catalog.sql" > "$D/before.txt"
$P -f "$S/walker.sql" >/dev/null 2>&1; $P -f "$S/walker.sql" >/dev/null 2>&1
echo "== catalog, before vs applied (expect 6 policies, 1 function, 1 table added)"
$P -At -F' | ' -f "$S/walker-catalog.sql" | diff "$D/before.txt" - || true
$P -f "$H/seed.sql" >/dev/null 2>&1 || true
echo "== walker writes (expect every one refused or 0 rows)"
$P -At -f "$H/writes.sql" 2>&1 | sed "s#psql:$H/##" || true
for who in "00000000-0000-0000-0000-0000000000e1 walker {}" "00000000-0000-0000-0000-0000000000d1 david {}" '00000000-0000-0000-0000-0000000000a1 pen {"app_metadata":{"role":"admin"}}'; do
  set -- $who; echo "== reads as $2"; $P -At -v uid="$1" -v claims="$3" -f "$H/probe.sql" 2>&1 | grep -v "^$\|^$1\|^{" | sed "s#psql:$H/##" || true
done
$P -f "$S/walker-rollback.sql" >/dev/null; $P -f "$S/walker-rollback.sql" >/dev/null
echo "== catalog, before vs rolled back (expect identical)"
$P -At -F' | ' -f "$S/walker-catalog.sql" | diff "$D/before.txt" - && echo "CATALOG IDENTICAL"
