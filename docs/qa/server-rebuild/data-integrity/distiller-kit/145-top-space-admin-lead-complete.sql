-- 145-top-space-admin-lead-complete.sql: a USER who is admin or lead of a TOP-LEVEL space and not member of it gets the member role.
-- Call of the QA lead with the product lead, 2026-12-03, shape R0 of list 138: "Complete. They run it already."
-- This is the opposite of rule R0 of 99-a4-membership-repair.sql (which removes admin and lead). Run this INSTEAD of
-- 99 R0; after it, 99 finds no such user. Production (list 138 of 2026-12-03): 15 roles, 9 users, 13 spaces.
-- R1 the user gets the member role of that top-level space, dated as the oldest admin or lead role held there (a row
--    dated today would become the newest credential and move the readings that measure against it).
-- Effect on the other shapes: a user completed here is member of the top-level space again, so the roles that user
-- holds in subspaces of it no longer count as "role below, not member of the top-level space" (shape R1 of list 138).
-- Subspaces are NOT touched. Organizations are not touched (144). Users are never deleted.
-- No authorization reset is needed for the role itself: rules name credentials.
-- touches: credential
\set ON_ERROR_STOP on
\pset footer off
\echo === top space admin and lead complete: image before
CREATE TEMP TABLE tc_cred AS SELECT * FROM credential;
CREATE TEMP TABLE tc_fix AS
SELECT c."actorId" AS actor, s.id AS space_id, min(c."createdDate") AS since, count(*) AS roles
  FROM credential c JOIN actor a ON a.id=c."actorId" AND a.type::text='user' JOIN space s ON s.id::text=c."resourceID" AND s.level=0
 WHERE c.type IN ('space-admin','space-lead')
   AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=c."resourceID")
 GROUP BY 1,2;
\echo === before: users who are admin or lead of a top-level space and not member of it (production: 15 roles, 9 users, 13 spaces)
SELECT coalesce(sum(roles),0) AS roles, count(DISTINCT actor) AS users, count(DISTINCT space_id) AS spaces, count(*) AS member_roles_to_add FROM tc_fix;
\echo === context: roles these users hold in subspaces of those spaces (they stop counting as "not member of the top-level space")
SELECT count(*) AS roles_below, count(DISTINCT c."actorId") AS users FROM credential c JOIN space s ON s.id::text=c."resourceID" AND s.level>0 JOIN tc_fix f ON f.actor=c."actorId" AND f.space_id=s."levelZeroSpaceID" WHERE c.type IN ('space-member','space-lead','space-admin');
\echo === R1: the member role of the top-level space
INSERT INTO credential (id, "createdDate", "updatedDate", version, "resourceID", type, issuer, expires, "actorId")
SELECT uuid_generate_v4(), f.since, f.since, 1, f.space_id::text, 'space-member', NULL, NULL, f.actor FROM tc_fix f;
\echo === check 1: the rule on the repaired state. Expected: 0
SELECT count(*) AS admin_or_lead_of_a_top_space_without_member FROM credential c JOIN actor a ON a.id=c."actorId" AND a.type::text='user' JOIN space s ON s.id::text=c."resourceID" AND s.level=0
 WHERE c.type IN ('space-admin','space-lead') AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=c."resourceID");
\echo === check 2: only what was meant to change changed. Expected: 0 gone; added = member_roles_to_add; 0 not meant; 0 changed; 0 pairs twice
SELECT (SELECT count(*) FROM tc_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) AS rows_gone,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM tc_cred o WHERE o.id=n.id)) AS rows_added,
       (SELECT count(*) FROM tc_fix) AS cases,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM tc_cred o WHERE o.id=n.id) AND (n.type<>'space-member' OR NOT EXISTS (SELECT 1 FROM tc_fix f WHERE f.actor=n."actorId" AND f.space_id::text=n."resourceID"))) AS added_not_meant,
       (SELECT count(*) FROM credential n JOIN tc_cred o ON o.id=n.id WHERE to_jsonb(n) IS DISTINCT FROM to_jsonb(o)) AS rows_changed,
       (SELECT count(*) FROM (SELECT 1 FROM credential m JOIN tc_fix f ON f.actor=m."actorId" AND f.space_id::text=m."resourceID" WHERE m.type='space-member' GROUP BY m."actorId",m."resourceID" HAVING count(*)>1) d) AS member_pairs_twice_among_the_cases;
\echo === check 3: the added rows have the shape of the member rows that were there (expected: true, or empty when nothing was added)
SELECT bool_and(n.issuer IS NULL AND n.expires IS NULL AND n.version IN (SELECT DISTINCT version FROM tc_cred WHERE type='space-member')) AS same_shape FROM credential n WHERE NOT EXISTS (SELECT 1 FROM tc_cred o WHERE o.id=n.id);
\echo === top space admin and lead complete done.
