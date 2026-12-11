# common.sh: environment facts for the cluster run scripts (phoenix, acceptance: the same flow, another settings file). Sourced, not run. Nothing of the environment is in the repository.
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); KIT=$(cd "$here/.." && pwd)
# ENV picks the settings file: ENV=acceptance reads acceptance.env, ENV=phoenix (the default) reads phoenix.env.
ENV=${ENV:-phoenix}; case "$ENV" in *[!a-z0-9-]*) echo "refused: ENV may hold lower-case letters, digits and - only"; exit 2;; esac
envf="$here/$ENV.env"
[ -f "$envf" ] || { echo "refused: $envf is missing. Copy phoenix.env.example to $ENV.env and fill it in."; exit 2; }
. "$envf"
PREFIX=${PHX_DB_PREFIX:?set PHX_DB_PREFIX in $ENV.env, for example distill_prod_ or distill_acc_}
case "$PREFIX" in distill_?*_) ;; *) echo "refused: PHX_DB_PREFIX must look like distill_<name>_"; exit 2;; esac
CTX=${PHX_CONTEXT:?set PHX_CONTEXT in $ENV.env}; NS=${PHX_NAMESPACE:-default}
PGW=${PHX_PG_WORKLOAD:?set PHX_PG_WORKLOAD in $ENV.env}; U=${PHX_PGUSER:?set PHX_PGUSER in $ENV.env}
SRC=${PHX_SOURCE_DB:?set PHX_SOURCE_DB in $ENV.env: the database the copy reads}; DUMPS=${PHX_DUMP_DIR:?set PHX_DUMP_DIR in $ENV.env}; P=${PHX_PRIVATE_DIR:?set PHX_PRIVATE_DIR in $ENV.env}
case "$P" in "$KIT"*) echo "refused: PHX_PRIVATE_DIR is inside the kit. It must be outside every repository."; exit 2;; esac
KC="kubectl ${PHX_KUBECONFIG:+--kubeconfig $PHX_KUBECONFIG} --context $CTX -n $NS"
PS="$KC exec -i $PGW -- psql -U $U"
NEW=${NEW:?set NEW, the name of the new database, for example NEW=${PREFIX}YYYYMMDD}
LABEL=${LABEL:?set LABEL, the name of this run, for example LABEL=prod-YYYYMMDD}
case "$NEW" in "$PREFIX"?*) ;; *) echo "refused: $NEW does not start with $PREFIX, the prefix of the $ENV settings"; exit 2;; esac
[ "$NEW" != "$SRC" ] || { echo "refused: the new database is the source"; exit 2; }
mkdir -p "$P/runs/$LABEL"; chmod 700 "$P" 2>/dev/null || true
