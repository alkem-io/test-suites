#!/usr/bin/env bash
# phoenix-copy-run.sh: the copy step of the distiller on a cluster, as one command.
# It builds a NEW database that holds only the valid rows of the source. The source is only read.
# Does, in order, and stops at the first thing that is wrong:
#   1 checks that the new database does not exist (never drops anything)
#   2 puts the copy script (69-server-side.py) into the private folder, so its outputs with ids land there
#   3 runs the copy in the foreground of this terminal and waits for it
#   4 prints the report lines to paste (counts only)
#   5 checks on the copy that every kept file without a bucket has its policy and tag set
#   6 takes the dump of the copied state (the undo point) and proves it
# With --redo it first drops the database of a failed attempt and its staging folder in the pod. It asks you to type
# the database name before it drops anything, and it only accepts a name with the prefix of the settings file.
# usage: [ENV=acceptance] NEW=<prefix>YYYYMMDD LABEL=<name>-YYYYMMDD phoenix-copy-run.sh [--redo]
#   env: PAIRS  the pairs file of 41-inline-body-scan.py on the source (default: <private folder>/body-pairs.txt).
#               Without it the files that live whiteboards show are not kept (rule K3).
#        <private folder>/reject-seeds.txt  optional: rows a person ruled out, one per line: table|id|rule
# Environment facts come from <ENV>.env beside this file (see phoenix.env.example).
set -uo pipefail
. "$(cd "$(dirname "$0")" && pwd)/common.sh"
S="$P/69-server-side.py"; PAIRS=${PAIRS:-$P/body-pairs.txt}; SEEDS="$P/reject-seeds.txt"
log="$P/runs/$LABEL/flow/69-copy.out"; mkdir -p "$(dirname "$log")"
stop() { echo; echo "STOPPED: $*"; echo "Paste everything from the line '=== copy run' down to here."; exit 1; }
echo "=== copy run on $ENV, $(date '+%Y-%m-%d %H:%M'), source $SRC (read only), new database $NEW"

if [ "${1:-}" = "--redo" ]; then
  echo "--- 0 redo: drop the database of the failed attempt and its staging folder in the pod"
    read -r -p "Type the database name to drop it ($NEW): " a; [ "$a" = "$NEW" ] || stop "name not typed, nothing dropped"
  $KC exec $PGW -- sh -c "dropdb -U $U --if-exists $NEW && rm -rf /tmp/phoenix-distill/$NEW" || stop "the drop failed"
  echo "dropped"
fi
echo "--- 1 the new database must not exist"
n=$($KC exec $PGW -- psql -U $U -d postgres -X -At -c "select count(*) from pg_database where datname='$NEW'") || stop "cannot reach the database pod"
[ "$n" = 0 ] || stop "database $NEW exists already. Nothing was changed. A person decides what to do with it."
pgrep -f 69-server-side.py >/dev/null && stop "a copy is still running on this machine"
echo "ok: not there"

echo "--- 2 the copy script goes into the private folder"
install -m 700 "$here/69-server-side.py" "$S" || stop "cannot write $S"
python3 -m py_compile "$S" || stop "the copy script does not compile"
[ -r "$PAIRS" ] && echo "pairs file: found" || { echo "pairs file: NOT found. Files shown by live whiteboards will not be kept (rule K3)."; PAIRS=""; }
[ -r "$SEEDS" ] && echo "reject seeds: found" || { echo "reject seeds: none"; SEEDS=""; }

echo "--- 3 the copy (20 to 35 minutes; keep this terminal open and the laptop awake)"
t0=$(date +%s)
env KIT_DIR="$KIT" PODTMP=/tmp/phoenix-distill PGUSER_=$U ${SEEDS:+REJECT_SEEDS_FILE="$SEEDS"} \
  KUBECTL="$KC exec -i $PGW --" \
  python3 "$S" "$SRC" "$NEW" "$LABEL" ${PAIRS:+--pairs "$PAIRS"} > "$log" 2>&1 &
pid=$!
while kill -0 $pid 2>/dev/null; do sleep 60; echo "    running, $(( ($(date +%s)-t0)/60 )) min"; done
wait $pid; rc=$?
echo "copy ended after $(( ($(date +%s)-t0)/60 )) min, exit code $rc"
if [ $rc -ne 0 ]; then echo "--- last lines of the copy log"; tail -12 "$log" | cut -c1-300; stop "the copy failed"; fi

echo "--- 4 report lines (counts only)"
rep="$P/runs/$LABEL/69-report.txt"; [ -f "$rep" ] && [ "$rep" -nt "$log" -o "$rep" -ot "$log" ] || rep=""   # the report of THIS label, never the one of another run
[ -n "$rep" ] || rep=$(find "$P" "$KIT/runs/$LABEL" -name 69-report.txt -newer "$S" 2>/dev/null | head -1)
[ -n "$rep" ] || rep=$(find "$P" -path "*$LABEL*" -name 69-report.txt 2>/dev/null | head -1)
if [ -n "$rep" ]; then
  echo "report: $rep"
  grep -E '^--- (K[0-9]|reject set|kept rows that pointed)|removed, as ON DELETE|pointer emptied|^REJ|seeds' "$rep" | cut -c1-260
else echo "report file not found; the copy log ends with:"; tail -8 "$log" | cut -c1-260; fi

echo "--- 5 kept files without a bucket on the copy (expected: without_policy 0 and without_tag_set 0)"
$KC exec -i $PGW -- psql -U $U -d "$NEW" -X -c 'SELECT count(*) AS files_without_bucket, count(*) FILTER (WHERE ap.id IS NULL) AS without_policy, count(*) FILTER (WHERE t.id IS NULL) AS without_tag_set, (SELECT count(*) FROM file) AS all_files FROM file f LEFT JOIN authorization_policy ap ON ap.id = f."authorizationId" LEFT JOIN tagset t ON t.id = f."tagsetId" WHERE f."storageBucketId" IS NULL' || stop "the check on the copy failed"

echo "--- 6 dump of the copied state (the undo point)"
d=$DUMPS/$NEW-copied-state.dump
$KC exec $PGW -- sh -c "pg_dump -U $U -Fc -d $NEW -f $d" || stop "the dump failed"
$KC exec $PGW -- sh -c "echo \"entries in the dump: \$(pg_restore -l $d | grep -c '^[0-9]')\"; wc -c $d" || stop "the dump cannot be read"
echo
echo "=== DONE. Paste everything from the line '=== copy run' down to here. Do not start the repairs yet."
