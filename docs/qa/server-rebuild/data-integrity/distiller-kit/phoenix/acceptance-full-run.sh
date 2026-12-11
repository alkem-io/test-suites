#!/usr/bin/env bash
# acceptance-full-run.sh: the whole distiller on ACCEPTANCE as one command, ending before the authorization reset.
# It holds no steps of its own: it sets ENV=acceptance and starts phoenix-full-run.sh, so that acceptance and phoenix
# run the same flow. Settings come from acceptance.env beside this file (see phoenix.env.example).
# usage: NEW=distill_acc_YYYYMMDD LABEL=acc-YYYYMMDD [SRC_RUN=<label>] [FIRST=<db>] [FROM=repairs|guards|compare] acceptance-full-run.sh
ENV=acceptance exec "$(cd "$(dirname "$0")" && pwd)/phoenix-full-run.sh" "$@"
