# The distiller on a cluster, from scratch, as one command

This folder runs the distiller on a database that lives in a cluster, for example a copy of production.
It ends **before the authorization reset**. Its result is a cleaned and repaired database and a dump of it.
What comes after (a reset, a migration to a new server, a switch of an environment) is not part of it.

**One flow for every environment.** The same two scripts run on phoenix and on acceptance. Only the settings file
differs: `phoenix.env` or `acceptance.env`, picked with `ENV`. The steps, the repair list and the guards are the same.

It was first run on a production backup in December 2026. The scripts here are the ones of that run, with
every environment name taken out. They were not run again after that edit: the first run on a cluster with
the files of this folder is also their test. They refuse to start on a wrong name or a missing setting.

## What it does

| Step | What happens | Changes what | Time |
|---|---|---|---|
| 1. Copy | Only the valid rows of the source go into a NEW database. A dump of that state is taken | Creates the new database | 20 to 35 minutes |
| 2. Repairs | The repair files of [`../repairs-production.list`](../repairs-production.list) run in its order, each in its own transaction | The new database only | a few minutes |
| 3. Dump | A dump of the repaired state. This is the hand-over state | Writes one file in the pod | a few minutes |
| 4. Guards | All guards on the new database. The failing lines are printed | Nothing | 10 to 15 minutes |
| 5. Compare | Optional: the new database against an earlier cleaned copy of the same source, table by table | Nothing | a few minutes |

Rules it keeps:

- The source database is only read.
- It only writes to a database whose name starts with the prefix of the settings file: `distill_prod_` on phoenix, `distill_acc_` on acceptance. A name of the other environment is refused.
- It drops nothing. A database of a failed attempt is dropped only with `--redo` on the copy script, after you type its name.
- It points no server at anything.
- It stops at the first thing that is wrong and says where.
- Users are never deleted. Three repairs delete rows of other kinds: empty twins of packs (143), empty twins of tag sets (152) and subspaces without collaboration (155).

## What you need

- `kubectl` access to the cluster, with the right to exec into the database workload.
- A database user that may create a database and read the source.
- Free space on the data volume of the database for a second database and two dumps.
- `python3` and `bash` on your machine. Nothing is installed in the cluster.
- A private folder on your machine, outside every repository. Outputs that hold ids go there.
- The laptop awake and the terminal open for the whole run.

## Set up, once

One settings file per environment. Both are in `.gitignore` and are never committed.

```bash
cp phoenix.env.example phoenix.env
```

```bash
cp phoenix.env.example acceptance.env
```

Fill in each file with the values of its cluster.

| Setting | Meaning |
|---|---|
| `PHX_KUBECONFIG` | Path of the kubeconfig file. Empty means the default one |
| `PHX_CONTEXT` | kubectl context of the cluster |
| `PHX_NAMESPACE` | Namespace of the database workload |
| `PHX_PG_WORKLOAD` | The database workload as kubectl names it, for example `deploy/<name>` |
| `PHX_PGUSER` | Database user |
| `PHX_SOURCE_DB` | Name of the source database, the one the copy reads. It is only read. No default: empty is refused. The run prints it in its first line |
| `PHX_DUMP_DIR` | Folder in the pod, on the data volume, for the two dumps |
| `PHX_PRIVATE_DIR` | Private folder on your machine. Must be outside the kit. Use one folder per environment |
| `PHX_DB_PREFIX` | Every database the run makes must start with this: `distill_prod_` on phoenix, `distill_acc_` on acceptance |

## Step 0: the source database

The copy reads a database, not a backup file. So a backup is first restored into a database of its own, next to the
live one, by a person. The live database is not touched. This step is not scripted: where the backups are and how
they reach the pod differs per environment.

1. Bring the backup file into the database pod, on the data volume. How: the way of the environment.

```bash
<the command of the environment that puts the backup file into the pod>
```

2. Create the source database and restore into it. The name must not be the live one.

```bash
kubectl --context <context> -n <namespace> exec <workload> -- createdb -U <user> alkemio_src_YYYYMMDD
```

```bash
kubectl --context <context> -n <namespace> exec <workload> -- pg_restore -U <user> --no-owner -d alkemio_src_YYYYMMDD <path of the backup file in the pod>
```

3. Check that it holds data. The two numbers must not be 0.

```bash
kubectl --context <context> -n <namespace> exec <workload> -- psql -U <user> -d alkemio_src_YYYYMMDD -At -c 'select (select count(*) from "user"), (select count(*) from space)'
```

4. Put the name into the settings file: `PHX_SOURCE_DB=alkemio_src_YYYYMMDD`.

A source that is the live database works too, since it is only read. But a live database that was cleaned before
gives a run that shows little: use a backup from before the cleaning.

## Before the run: guards on the source, and the pairs file

The copy needs to know which files live whiteboards show, so that it keeps them. That list is the pairs file.
The summary after the run needs the guard readings of the source. Both come from one guard run on the source.
It only reads.

```bash
cd ..
```

```bash
export PSQL="kubectl --context <context> -n <namespace> exec -i <workload> -- psql -U <user>"
```

```bash
./run-guards.sh <source-label> <source database>
```

```bash
./41-inline-body-scan.py <source database> <private folder>/body-pairs.txt
```

```bash
./66-guard-summary.py <source-label> --mode source --save-baseline
```

The pairs file holds ids. It stays in the private folder.

Optional: `<private folder>/reject-seeds.txt` names rows that a person ruled out of the copy, one per line as
`table|id|rule`. The rule must start with `platform-decision`. It holds ids of one data set: never commit it.

## The run

On phoenix:

```bash
NEW=distill_prod_20270115 LABEL=prod-20270115 SRC_RUN=<source-label> ./phoenix-full-run.sh
```

On acceptance, the same flow, through its own command:

```bash
NEW=distill_acc_20270115 LABEL=acc-20270115 SRC_RUN=<source-label> ./acceptance-full-run.sh
```

`acceptance-full-run.sh` holds no steps of its own. It sets `ENV=acceptance` and starts `phoenix-full-run.sh`, so
the two environments cannot drift apart.

| Variable | Meaning | Needed |
|---|---|---|
| `ENV` | `phoenix` or `acceptance`: which settings file is read | no, default `phoenix` |
| `NEW` | Name of the new database. Must start with the prefix of the settings file and must not exist | yes |
| `LABEL` | Name of this run. Names the output folders | yes |
| `SRC_RUN` | Label of the guard run on the source | no, but without it some guards report NO BASELINE |
| `FIRST` | An earlier cleaned copy of the same source, to compare with | no, step 5 is skipped without it |
| `FROM` | `repairs`, `guards` or `compare`: go on from that step after a stop | no |
| `REPAIRS_LIST` | Another repair list file | no, default `repairs-production.list` on every environment |
| `REPAIR_ARGS` | A ruling a person gives to a repair, as psql arguments. See "A ruling for a broken top-level space" | no |
| `SKIP_BODY_SCAN` | Set to `1` to leave out guard 41. See "The body scan" | no |

### A ruling for a broken top-level space

Repair 155 removes spaces that have no collaboration, their content part. Such a space is a creation that stopped
half way and cannot be opened. Subspaces go without a question. A top-level space (level 0) goes only when a person
has ruled it and says how many:

```bash
REPAIR_ARGS="-v l0_ruled=1" NEW=distill_prod_20270115 LABEL=prod-20270115 SRC_RUN=<source-label> ./phoenix-full-run.sh
```

The number must equal what the data holds, so a ruling for one space never covers a second one.

| The run is started | The data holds | Repair 155 prints |
|---|---|---|
| with `l0_ruled=1` | one broken top-level space | `APPLIED  155-space-without-collaboration-delete` and the rows per table |
| without `REPAIR_ARGS` | one broken top-level space | `STOPPED ... top-level spaces without collaboration: 1, ruled by a person: 0` |
| with `l0_ruled=1` | none, or two | `STOPPED`, with both numbers. Nothing is removed |
| without `REPAIR_ARGS` | broken subspaces only | `APPLIED`, as before |

What goes with a removed space: its own parts, the roles held in it, the activity and notifications that name it.
What stays: every user, every organization, the account of the space. Guard A3 G7 reads the broken spaces before
and after; guard 126 reads a top-level space without a plan, which a half-made space also is.

To see what the repair would do without keeping anything, rehearse it on the new database, from the kit folder,
with `PSQL` set to the psql command of the environment:

```bash
REPAIR_ARGS="-v l0_ruled=1" ./rehearse-repair.sh <label> <new-database> 155-space-without-collaboration-delete.sql
```

It must print `rolled_back=1` and `KEPT NOTHING`. When it cannot connect it prints `rc=2` and `rolled_back=0`:
then nothing ran and the `KEPT NOTHING` line says nothing.

### The body scan

Guard 41 looks inside every kept whiteboard and memo for the id of a rejected row. The bodies are packed, so the
script unpacks them on the machine that runs the guards: every body leaves the database host. Where that is not
wanted, set the switch. The summary then reads the guard as NOT RUN, "skipped on purpose", not as FAIL.

```bash
SKIP_BODY_SCAN=1 NEW=distill_prod_20270115 LABEL=prod-20270115 SRC_RUN=<source-label> ./phoenix-full-run.sh
```

The two settings can stand in front of the same command.

### Acceptance: what differs from the run of November 2026

The first acceptance run used the acceptance flow (`../87-distill-flow.sh`) with the repairs ruled at that time.
This run uses the list ruled for production, so that both environments get the same result by the same steps.

| Then on acceptance | Now, on both |
|---|---|
| Repair 99 removed some subspace roles and kept the doubtful ones | 154 completes, 156 removes |
| Repair 120 removed lead or admin from a non-member | 144, 145 and 146 give the member role |
| Repair 130 gave a new handle to packs that share one | 143 deletes the empty twin |
| Repair 125 gave the free plan to spaces with no plan | not in the list until product has answered for production |
| The flow went on into the authorization reset | the run ends before it |

The source must be a database as the environment produced it, not one that was cleaned before. On an already
cleaned database the copy rejects little and most repairs find nothing to do.

## What a good run prints

The numbers differ per data set. `<n>` stands for a count.

```text
=== full run on phoenix, 2027-01-15 09:00, source <source database> (read only), new database distill_prod_20270115, label prod-20270115
##### 1 the copy
=== copy run on phoenix, 2027-01-15 09:00, source <source database> (read only), new database distill_prod_20270115
--- 1 the new database must not exist
ok: not there
--- 2 the copy script goes into the private folder
pairs file: found
reject seeds: none
--- 3 the copy (20 to 35 minutes; keep this terminal open and the laptop awake)
    running, 1 min
    ...
copy ended after <n> min, exit code 0
--- 4 report lines (counts only)
--- reject set: <n> rows in <n> tables (classifier steps 1 and 2 with the rulings applied)
--- K1 virtual contributors kept although their knowledge source is gone: <n>
--- K3 files kept because a live whiteboard shows them (keep-only, bucket untouched): <n> files, <n> policies, <n> tag sets
--- 5 kept files without a bucket on the copy (expected: without_policy 0 and without_tag_set 0)
--- 6 dump of the copied state (the undo point)
entries in the dump: <n>
=== DONE. ...
##### 2 the repairs (25 files, in the order of repairs-production.list)
APPLIED 45-b3-repair ...
...
applied 25 of 25, stopped 0
##### 3 dump of the repaired state
entries in the dump: <n>
##### 4 the guards on distill_prod_20270115
... rc=0
FAIL ...            (one line per failing guard, or none)
=== DONE. New database: distill_prod_20270115. Dumps in the pod: ...-copied-state.dump and ...-repaired-state.dump
This is the state BEFORE the authorization reset. Do not point any server at the new database.
```

## How to read the result

| You see | Meaning | What to do |
|---|---|---|
| `=== DONE` and no FAIL line | The cleaned database is ready | Hand over the repaired-state dump |
| `=== DONE` and FAIL lines | The run finished. Some guards do not meet their expectation | A person reads each line. On a new data set some expectations are those of acceptance and do not fit |
| `NO BASELINE` | The guard must read the same as on the source, and no source run was given | Give `SRC_RUN` |
| `STOPPED: ...` | The script stopped at that step. Nothing after it ran | Read the line. See the table below |

## When it stops

| Stop | State | Way on |
|---|---|---|
| "database ... exists already" | Nothing changed | Choose another `NEW`, or a person decides about the existing one |
| "the copy failed" | A half-built database may exist | `./phoenix-copy-run.sh --redo` with the same `NEW` and `LABEL`. It asks for the name before it drops |
| "not every repair was applied" | Some repairs are in, one stopped on its own check and wrote nothing | A person reads the output of that repair. The undo point is the copied-state dump. Do not go on before that |
| "the repairs were applied already" | The repairs ran on this label before | `FROM=guards` |
| a stop in step 3, 4 or 5 | The data is complete | `FROM=guards` or `FROM=compare` |

A repair stops when the data does not have the shape its ruling was made for. That is a result, not a fault of
the script. Nothing of that file is kept.

A stop with "top-level spaces without collaboration" is repair 155: a person looks at the space, and when it is
ruled, the run is started again from scratch with `REPAIR_ARGS` and another `NEW`.

Do not end a run with Ctrl-C. The psql session inside the database pod goes on without the terminal. To see it,
ask the database for its sessions (`pg_stat_activity`).

## Where the results are

| What | Where | Holds ids or names |
|---|---|---|
| The cleaned database | In the cluster, named `NEW` | yes, it is the data |
| Dump after the copy | In the pod, `<PHX_DUMP_DIR>/<NEW>-copied-state.dump` | yes |
| Dump after the repairs, the hand-over state | In the pod, `<PHX_DUMP_DIR>/<NEW>-repaired-state.dump` | yes |
| Copy report | `<private folder>/runs/<LABEL>/69-report.txt` | no, counts |
| List of rejected rows | `<private folder>/runs/<LABEL>/69-reject-list.csv` | yes |
| Output of each repair | `../runs/<LABEL>-repairs/` | no, counts |
| Guard output | `../runs/<LABEL>-guards/` | no, counts |

`runs/` is in `.gitignore`. Dumps and the reject list are never committed and never leave the cluster or the
private folder without a decision of a person.

## After the run: the side databases

The run checks the platform database. The other databases of the data set (chat, login, tokens, assistant, file
backup, office documents) are checked against the new database with one more guard run. It only reads. The side
databases must be in the same Postgres, restored the way of step 0 if they are not there.

```bash
cd ..
```

```bash
export PSQL="kubectl --context <context> -n <namespace> exec -i <workload> -- psql -U <user>"
```

```bash
./run-guards.sh <LABEL>-side <NEW> <synapse_db> <kratos_db> <hydra_db> <assistant_db> <filebackup_db> <wopi_db>
```

```bash
./66-guard-summary.py <LABEL>-side --mode distilled --source <source-label> --only FAIL
```

## After the run: the hand-over

The hand-over state is the dump after the repairs: `<PHX_DUMP_DIR>/<NEW>-repaired-state.dump` in the pod. It is the
database before the authorization reset. Whoever takes it on (a reset, a migration) starts from this file or from
the database `NEW` itself.

The dump holds personal data. It leaves the pod only on a decision of a person, and never into a repository.

1. Take its checksum in the pod, and give the checksum with the file.

```bash
kubectl --context <context> -n <namespace> exec <workload> -- sha256sum <PHX_DUMP_DIR>/<NEW>-repaired-state.dump
```

2. Hand it over the way the receiver asks for. If the receiver reads the same Postgres, nothing has to be moved:
   give the database name `NEW` and the checksum.

3. Give with it, as counts only: the copy report (`69-report.txt`), the line `applied <n> of <n>, stopped 0`, and
   the failing guard lines if there are any.

## What is not in the run

| Not included | Why |
|---|---|
| Authorization reset | The distiller ends before it. On the acceptance flow it is step 4 of `../87-distill-flow.sh` |
| Switch of an environment | Asked, approved and made by a person. See `../89-switch-gate.sh` |
| The side databases (chat, login, tokens, assistant, file backup, office documents) | The guards of this run read the platform database only. See "After the run: the side databases" |
| The restore of a backup into the source database | Differs per environment. See "Step 0" |
| Repairs 99, 120 and 130 | Replaced by product rulings: 154 and 156, 144 to 146, and 143 |
| Repair 125, free plan for spaces with no plan | Waits for an answer of product. Guard 126 shows whether the question exists on the data |
| Any change to files without a bucket, or to file bodies | Kept exactly as stored |

## The files here

| File | What it is |
|---|---|
| `phoenix-full-run.sh` | The one command: copy, repairs, dump, guards, compare |
| `acceptance-full-run.sh` | The one command for acceptance. Sets `ENV=acceptance` and starts `phoenix-full-run.sh` |
| `phoenix-copy-run.sh` | Step 1 alone. Called by the full run. Also the way to redo a failed copy |
| `69-server-side.py` | The copy itself, in the form that moves all data inside the pod. The local form is `../69-distill-copy.py` |
| `common.sh` | Reads the settings file of `ENV` and refuses wrong names. Sourced by the two scripts |
| `phoenix.env.example` | The settings to fill in, for `phoenix.env` and for `acceptance.env` |
