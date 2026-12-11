-- 156-subspace-role-without-top-space-remove.sql: a USER who holds member, lead or admin of a subspace (L1 or L2) and
--   is NOT member of the top-level space (L0) loses these roles in that subspace (shape R1 of list 138), 2026-12-04.
-- Ruled by product on 2026-12-04: "remove all, they are old accounts/old spaces" (production copy: 77 roles of 8 users
--   in 39 subspaces: member 41, admin 33, lead 3; given 2021 to 2024).
-- Repair 99 removes the same shape but KEEPS a holding on a subspace with no sure creation record (never on doubt).
--   The 77 are those kept ones. This file removes them on the ruling, creation record or not. Run it AFTER 99.
-- R1 the member, lead and admin credentials of the user in that subspace go.
-- R2 space-subspace-admin on a parent goes when the user lost an admin role under it and is admin of no subspace of
--    that parent any more (what the server does on removal, role.set.service.ts removeActorFromRole).
-- R0 stops when more than :max_users users (default 25) are touched: that many is not the ruled case, a person looks.
-- Only users. Organizations and virtual contributors are not touched. Users are never deleted. Only DELETE of role
--   credentials; nothing is inserted or updated. Counted as information: subspaces left without any admin.
-- No authorization reset is needed: rules name credentials, the credentials go.
-- touches: credential
-- usage: through 74-apply-repairs.sh (one transaction). Another limit: psql -v max_users=40
\set ON_ERROR_STOP on
\pset footer off
\if :{?max_users} \else \set max_users 25 \endif
SELECT set_config('nt.max', :'max_users', false) \g /dev/null
\echo === subspace role without top space: image before
CREATE TEMP TABLE nt_cred AS SELECT * FROM credential;
CREATE TEMP TABLE nt_del AS
SELECT c.id AS cid, c.type::text AS t, c."actorId" AS u, s.id AS sid, s.level, s."parentSpaceId" AS p, s."levelZeroSpaceID" AS l0
  FROM credential c JOIN "user" us ON us.id=c."actorId" JOIN space s ON s.id::text=c."resourceID" AND s.level>0
 WHERE c.type::text IN ('space-member','space-lead','space-admin')
   AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type::text='space-member' AND m."resourceID"=s."levelZeroSpaceID"::text);
CREATE TEMP TABLE nt_sub AS
SELECT c.id AS cid FROM credential c
 WHERE c.type::text='space-subspace-admin'
   AND EXISTS (SELECT 1 FROM nt_del d WHERE d.t='space-admin' AND d.u=c."actorId" AND d.p::text=c."resourceID")
   AND NOT EXISTS (SELECT 1 FROM credential x JOIN space ch ON ch.id::text=x."resourceID"
                    WHERE x.type::text='space-admin' AND x."actorId"=c."actorId" AND ch."parentSpaceId"::text=c."resourceID"
                      AND x.id NOT IN (SELECT cid FROM nt_del));
\echo === before (production copy of 2026-12-04: 77 roles, 8 users, 39 subspaces; member 41, admin 33, lead 3)
SELECT count(*) AS roles_to_remove, count(DISTINCT u) AS users, count(DISTINCT sid) AS subspaces, count(DISTINCT l0) AS top_level_spaces,
       count(*) FILTER (WHERE t='space-member') AS member, count(*) FILTER (WHERE t='space-admin') AS admin, count(*) FILTER (WHERE t='space-lead') AS lead,
       (SELECT count(*) FROM nt_sub) AS subspace_admin_on_a_parent_to_remove
  FROM nt_del;
\echo === information: subspaces that have an admin today and will have none after (users, organizations and others counted)
SELECT count(*) AS subspaces_left_without_admin FROM (SELECT DISTINCT sid FROM nt_del WHERE t='space-admin') d
 WHERE NOT EXISTS (SELECT 1 FROM credential x WHERE x.type::text='space-admin' AND x."resourceID"=d.sid::text AND x.id NOT IN (SELECT cid FROM nt_del));
\echo === R0: stop when a case needs a person (expected: no error)
DO $$ BEGIN
  IF (SELECT count(DISTINCT u) FROM nt_del) > current_setting('nt.max')::int THEN
    RAISE EXCEPTION 'subspace role without top space: % users, above the limit %: a person looks before any row is written', (SELECT count(DISTINCT u) FROM nt_del), current_setting('nt.max');
  END IF;
  IF EXISTS (SELECT 1 FROM nt_del d WHERE d.l0 IS NULL OR NOT EXISTS (SELECT 1 FROM space z WHERE z.id=d.l0 AND z.level=0)) THEN
    RAISE EXCEPTION 'subspace role without top space: a subspace names no top-level space, the rule cannot be read there';
  END IF;
END $$;
\echo === R1: the member, lead and admin credentials go
DELETE FROM credential c USING nt_del d WHERE c.id=d.cid;
\echo === R2: space-subspace-admin on the parent goes
DELETE FROM credential c USING nt_sub d WHERE c.id=d.cid;
\echo === check 1: the rule on the repaired state. Expected: 0 and 0
SELECT (SELECT count(*) FROM credential c JOIN "user" us ON us.id=c."actorId" JOIN space s ON s.id::text=c."resourceID" AND s.level>0
         WHERE c.type::text IN ('space-member','space-lead','space-admin')
           AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type::text='space-member' AND m."resourceID"=s."levelZeroSpaceID"::text)) AS user_roles_below_without_the_top_level_space,
       (SELECT count(*) FROM credential c JOIN "user" us ON us.id=c."actorId" WHERE c.type::text='space-subspace-admin'
           AND c."actorId" IN (SELECT u FROM nt_del WHERE t='space-admin')
           AND NOT EXISTS (SELECT 1 FROM credential x JOIN space ch ON ch.id::text=x."resourceID"
                            WHERE x.type::text='space-admin' AND x."actorId"=c."actorId" AND ch."parentSpaceId"::text=c."resourceID")
           AND c.id IN (SELECT id FROM nt_cred)
           AND EXISTS (SELECT 1 FROM nt_del d WHERE d.t='space-admin' AND d.u=c."actorId" AND d.p::text=c."resourceID")) AS subspace_admin_left_with_no_admin_role_below;
\echo === check 2: only what was meant to change changed. Expected: 0 inserted, 0 changed, deleted = meant, 0, 0; users before = after
SELECT (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM nt_cred o WHERE o.id=n.id)) AS inserted,
       (SELECT count(*) FROM credential n JOIN nt_cred o ON o.id=n.id WHERE to_jsonb(n) IS DISTINCT FROM to_jsonb(o)) AS changed,
       count(*) AS deleted, (SELECT count(*) FROM nt_del) + (SELECT count(*) FROM nt_sub) AS meant,
       count(*) FILTER (WHERE o.id NOT IN (SELECT cid FROM nt_del UNION ALL SELECT cid FROM nt_sub)) AS deleted_not_meant,
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "user" us WHERE us.id=o."actorId")) AS deleted_of_a_non_user,
       count(DISTINCT o."actorId") AS users_touched, (SELECT count(*) FROM "user") AS users_after
  FROM nt_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id);
\echo === check 3: no user touched lost a credential of another kind, and none lost membership of a top-level space. Expected: 0 and 0
SELECT (SELECT count(*) FROM nt_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)
          AND o.type::text NOT IN ('space-member','space-lead','space-admin','space-subspace-admin')) AS deleted_of_another_type,
       (SELECT count(*) FROM nt_cred o JOIN space s ON s.id::text=o."resourceID" AND s.level=0
         WHERE o.type::text IN ('space-member','space-lead','space-admin') AND NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) AS deleted_on_a_top_level_space;
DO $$ BEGIN
  IF (SELECT count(*) FROM nt_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) <> (SELECT count(*) FROM nt_del) + (SELECT count(*) FROM nt_sub)
     OR EXISTS (SELECT 1 FROM nt_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id) AND o.id NOT IN (SELECT cid FROM nt_del UNION ALL SELECT cid FROM nt_sub))
     OR EXISTS (SELECT 1 FROM credential n WHERE NOT EXISTS (SELECT 1 FROM nt_cred o WHERE o.id=n.id))
     OR EXISTS (SELECT 1 FROM credential c JOIN "user" us ON us.id=c."actorId" JOIN space s ON s.id::text=c."resourceID" AND s.level>0
                 WHERE c.type::text IN ('space-member','space-lead','space-admin')
                   AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type::text='space-member' AND m."resourceID"=s."levelZeroSpaceID"::text)) THEN
    RAISE EXCEPTION 'subspace role without top space: the rows written are not the rows meant';
  END IF;
END $$;
\echo === subspace role without top space done
