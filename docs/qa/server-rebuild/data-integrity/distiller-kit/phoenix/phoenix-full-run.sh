#!/usr/bin/env bash
# phoenix-full-run.sh: the whole distiller on a cluster FROM SCRATCH, as one command. It ends BEFORE the authorization
# reset: its result is a cleaned and repaired database and a dump of it. What happens next (a reset, a migration, a
# switch) is not part of the distiller.
# The source is only read. No server is pointed at anything. Nothing is dropped.
#   1 copy only the valid rows of the source into the new database (phoenix-copy-run.sh; 20 to 35 minutes), with its dump
#   2 all repairs of repairs-production.list, in its order, each file in its own transaction
#   3 dump of the repaired state
#   4 the guards on the new database, and the failing lines
#   5 optional: the new database against an earlier cleaned copy, table by table (92-compare-runs.sh)
# It stops at the first thing that is wrong and says where. It refuses a second run of the repairs on the same label.
# usage: [ENV=acceptance] NEW=<prefix>YYYYMMDD LABEL=<name>-YYYYMMDD phoenix-full-run.sh
#   env: ENV      which settings file: phoenix (default, phoenix.env) or acceptance (acceptance.env). The flow is the same.
#        REPAIRS_LIST  another repair list file (default: repairs-production.list, the same on every environment)
#        SRC_RUN  label of the guard run on the SOURCE (run-guards.sh on the source database). With it the summary
#                 compares the guards that must read the same as on the source. Without it those report NO BASELINE.
#        FIRST    an earlier cleaned copy of the SAME source to compare with. Without it step 5 is skipped.
#        FROM=repairs|guards|compare   go on from that step after a stop (the earlier steps are not run again)
# Environment facts come from <ENV>.env beside this file (see phoenix.env.example).
set -uo pipefail
. "$(cd "$(dirname "$0")" && pwd)/common.sh"
SRC_RUN=${SRC_RUN:-}; FIRST=${FIRST:-}; LIST=${REPAIRS_LIST:-$KIT/repairs-production.list}
stop() { echo; echo "STOPPED: $*"; echo "Paste everything from the line '=== full run' down to here."; exit 1; }
step() { case "${FROM:-copy}" in copy) return 0;; repairs) [ "$1" != copy ];; guards) [ "$1" = guards ] || [ "$1" = compare ];; compare) [ "$1" = compare ];; *) return 1;; esac; }
t0=$(date +%s); el() { echo "    (minute $(( ($(date +%s)-t0)/60 )))"; }
echo "=== full run on $ENV, $(date '+%Y-%m-%d %H:%M'), source $SRC (read only), new database $NEW, label $LABEL${FIRST:+, compared with $FIRST}"
[ "$NEW" != "$FIRST" ] || stop "refused: the new database is the first copy"
[ -r "$LIST" ] || stop "the repair list $LIST is missing"
REPAIRS=$(grep -v '^[[:space:]]*#' "$LIST" | tr '\n' ' '); n=$(echo $REPAIRS | wc -w)
for f in $REPAIRS; do [ -r "$KIT/$f" ] || stop "kit file $f is missing"; done
mkdir -p "$P/runs/$LABEL"; marker="$P/runs/$LABEL/full-run-repairs.marker"

if step copy; then
  echo "##### 1 the copy"
  NEW="$NEW" LABEL="$LABEL" "$here/phoenix-copy-run.sh" || stop "the copy step stopped (see above). Nothing else was run."
  el
fi

if step repairs; then
  echo "##### 2 the repairs ($n files, in the order of $(basename "$LIST"))"
  [ -e "$marker" ] && stop "the repairs were applied already on $NEW ($(cat "$marker")). Go on with FROM=guards."
  $KC exec $PGW -- sh -c "test -s $DUMPS/$NEW-copied-state.dump" || stop "no dump of the copied state: the copy step did not finish"
  out=$(cd "$KIT" && PSQL="$PS" ./74-apply-repairs.sh "$LABEL-repairs" "$NEW" $REPAIRS 2>&1); echo "$out"
  date '+%Y-%m-%d %H:%M' > "$marker"
  a=$(echo "$out" | grep -c '^APPLIED'); s=$(echo "$out" | grep -c '^STOPPED')
  echo "applied $a of $n, stopped $s"
  [ "$s" = 0 ] && [ "$a" = "$n" ] || stop "not every repair was applied. The undo point is the dump $NEW-copied-state.dump in the pod. Do not go on before a person has read this."
  echo "##### 3 dump of the repaired state"
  d=$DUMPS/$NEW-repaired-state.dump
  $KC exec $PGW -- sh -c "pg_dump -U $U -Fc -d $NEW -f $d" || stop "the dump failed"
  $KC exec $PGW -- sh -c "echo \"entries in the dump: \$(pg_restore -l $d | grep -c '^[0-9]')\"; wc -c $d" || stop "the dump cannot be read"
  el
fi

if step guards; then
  echo "##### 4 the guards on $NEW"
  (cd "$KIT" && PSQL="$PS" ./run-guards.sh "$LABEL-guards" "$NEW" 2>&1 | grep -E 'rc=|VERDICT|skipped' | cut -c1-160)
  (cd "$KIT" && ./66-guard-summary.py "$LABEL-guards" --mode distilled ${SRC_RUN:+--source "$SRC_RUN"} --only FAIL 2>&1 | cut -c1-260)
  el
fi

if step compare && [ -n "$FIRST" ]; then
  echo "##### 5 the new database against the first copy, table by table (reads only)"
  (cd "$KIT" && PSQL="$PS" ./92-compare-runs.sh in-pod "$FIRST" "$NEW" 2>&1 | cut -c1-200)
  echo "    Read: PASS means this run gives the same data as the earlier copy."
  echo "    'equal apart from time columns and generated ids' is expected for tables where a repair adds rows."
  el
fi
echo
echo "=== DONE. New database: $NEW. Dumps in the pod: $NEW-copied-state.dump and $NEW-repaired-state.dump"
echo "This is the state BEFORE the authorization reset. Do not point any server at the new database."
