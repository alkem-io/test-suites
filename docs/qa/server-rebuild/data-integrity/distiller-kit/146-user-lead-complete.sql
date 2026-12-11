-- 146-user-lead-complete.sql: a USER who is lead of a subspace and not member of it gets the member role.
-- Ruled by the QA lead on 2026-12-03: "this do it complete" (shape L, users, of list 138: production 4 roles, 1 user).
-- This is the opposite of rule R1 of 120-lead-without-member-repair.sql (which removes lead and admin). Run this
-- INSTEAD of 120; organizations are done by 144.
-- R1 the user gets the member role of that subspace, dated as the lead role.
-- ONLY where the user is member of every space above (top-level space, and the parent for a sub-subspace): that is
-- the "L" shape of list 138. A lead whose user is NOT member of a space above is LEFT and counted: completing it would
-- add to the shapes R1 and R2 of list 138, which product has not ruled.
-- Top-level spaces are not touched here (145 completes those).
-- Users are never deleted. No authorization reset is needed for the role itself: rules name credentials.
-- touches: credential
\set ON_ERROR_STOP on
\pset footer off
\echo === user lead complete: image before
CREATE TEMP TABLE ul_cred AS SELECT * FROM credential;
CREATE TEMP TABLE ul_fix AS
SELECT c."actorId" AS actor, s.id AS space_id, s.level, s."parentSpaceId" AS parent, s."levelZeroSpaceID" AS top, c."createdDate" AS since,
       EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=s."levelZeroSpaceID"::text)
         AND (s.level=1 OR EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=s."parentSpaceId"::text)) AS clear
  FROM credential c JOIN actor a ON a.id=c."actorId" AND a.type::text='user' JOIN space s ON s.id::text=c."resourceID" AND s.level>0
 WHERE c.type='space-lead' AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=c."resourceID");
\echo === before: users who are lead of a subspace and not member of it, by level (production: 4 roles, 1 user)
SELECT 'L' || level AS level, count(*) FILTER (WHERE clear) AS leads_to_complete, count(DISTINCT actor) FILTER (WHERE clear) AS users, count(*) FILTER (WHERE NOT clear) AS left_not_member_of_a_space_above FROM ul_fix GROUP BY 1 ORDER BY 1;
\echo === R1: the member role of that subspace
INSERT INTO credential (id, "createdDate", "updatedDate", version, "resourceID", type, issuer, expires, "actorId")
SELECT uuid_generate_v4(), f.since, f.since, 1, f.space_id::text, 'space-member', NULL, NULL, f.actor FROM ul_fix f WHERE f.clear;
\echo === check 1: the rule on the repaired state. Expected: the count left above
SELECT count(*) AS user_leads_of_a_subspace_without_member FROM credential c JOIN actor a ON a.id=c."actorId" AND a.type::text='user' JOIN space s ON s.id::text=c."resourceID" AND s.level>0
 WHERE c.type='space-lead' AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=c."resourceID");
\echo === check 2: only what was meant to change changed. Expected: 0 gone; added = cases; 0 not meant; 0 changed; 0 pairs twice
SELECT (SELECT count(*) FROM ul_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) AS rows_gone,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM ul_cred o WHERE o.id=n.id)) AS rows_added,
       (SELECT count(*) FROM ul_fix WHERE clear) AS cases,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM ul_cred o WHERE o.id=n.id) AND (n.type<>'space-member' OR NOT EXISTS (SELECT 1 FROM ul_fix f WHERE f.actor=n."actorId" AND f.space_id::text=n."resourceID" AND f.clear))) AS added_not_meant,
       (SELECT count(*) FROM credential n JOIN ul_cred o ON o.id=n.id WHERE to_jsonb(n) IS DISTINCT FROM to_jsonb(o)) AS rows_changed,
       (SELECT count(*) FROM (SELECT 1 FROM credential m JOIN ul_fix f ON f.actor=m."actorId" AND f.space_id::text=m."resourceID" WHERE m.type='space-member' GROUP BY m."actorId",m."resourceID" HAVING count(*)>1) d) AS member_pairs_twice_among_the_cases;
\echo === check 3: the added rows have the shape of the member rows that were there (expected: true, or empty when nothing was added)
SELECT bool_and(n.issuer IS NULL AND n.expires IS NULL AND n.version IN (SELECT DISTINCT version FROM ul_cred WHERE type='space-member')) AS same_shape FROM credential n WHERE NOT EXISTS (SELECT 1 FROM ul_cred o WHERE o.id=n.id);
\echo === user lead complete done.
