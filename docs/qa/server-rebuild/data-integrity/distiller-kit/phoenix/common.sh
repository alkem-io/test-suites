# common.sh: environment facts for the phoenix scripts. Sourced, not run. Nothing of the environment is in the repository.
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); KIT=$(cd "$here/.." && pwd)
[ -f "$here/phoenix.env" ] || { echo "refused: $here/phoenix.env is missing. Copy phoenix.env.example and fill it in."; exit 2; }
. "$here/phoenix.env"
CTX=${PHX_CONTEXT:?set PHX_CONTEXT in phoenix.env}; NS=${PHX_NAMESPACE:-default}
PGW=${PHX_PG_WORKLOAD:?set PHX_PG_WORKLOAD in phoenix.env}; U=${PHX_PGUSER:?set PHX_PGUSER in phoenix.env}
SRC=${PHX_SOURCE_DB:-alkemio}; DUMPS=${PHX_DUMP_DIR:?set PHX_DUMP_DIR in phoenix.env}; P=${PHX_PRIVATE_DIR:?set PHX_PRIVATE_DIR in phoenix.env}
case "$P" in "$KIT"*) echo "refused: PHX_PRIVATE_DIR is inside the kit. It must be outside every repository."; exit 2;; esac
KC="kubectl ${PHX_KUBECONFIG:+--kubeconfig $PHX_KUBECONFIG} --context $CTX -n $NS"
PS="$KC exec -i $PGW -- psql -U $U"
NEW=${NEW:?set NEW, the name of the new database, for example NEW=distill_prod_YYYYMMDD}
LABEL=${LABEL:?set LABEL, the name of this run, for example LABEL=prod-YYYYMMDD}
case "$NEW" in distill_prod_*) ;; *) echo "refused: $NEW is not a distill_prod_ database"; exit 2;; esac
[ "$NEW" != "$SRC" ] || { echo "refused: the new database is the source"; exit 2; }
mkdir -p "$P/runs/$LABEL"; chmod 700 "$P" 2>/dev/null || true
