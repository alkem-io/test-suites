-- 144-organization-lead-complete.sql: an ORGANIZATION that is lead of a space and not member of it gets the member role.
-- Ruled in the call of the QA lead with the product lead on 2026-12-03: "Organization is lead, not member: Complete."
-- This is rule R3 of 120-lead-without-member-repair.sql, alone: 120 also removes USER leads and stops on cases that
-- 99 has not taken, and both of those wait for product (lists 138). Run this file INSTEAD of 120 until they are ruled;
-- 120 after it finds no organization left.
-- What is wrong: the server gives lead on top of member. An organization lead with no member role is from 2022 and
-- 2023; it shows in the lead lists and is missing from the member list. Production (list 138 of 2026-12-01): 92
-- holdings, 27 organizations.
-- R1 the organization gets the member role of that subspace, dated as its lead role (a row dated today would become
--    the newest credential and move the readings that measure against it).
-- The spaces above are NOT touched: an organization may be member of a subspace without the parent (ruling 2026-11-19).
-- Top-level spaces are completed too: QA lead 2026-12-03, after the production run showed 28 such leads (15
-- organizations): "complete the 28 organization leads too". A second run finds only what is left, so it is safe to rerun.
-- Users are not touched. Not touched: every other credential, every other table.
-- No authorization reset is needed: rules name credentials; an organization does not sign in.
-- touches: credential
\set ON_ERROR_STOP on
\pset footer off
\echo === organization lead complete: image before
CREATE TEMP TABLE ol_cred AS SELECT * FROM credential;
CREATE TEMP TABLE ol_fix AS
SELECT c.id AS cid, c."actorId" AS actor, s.id AS space_id, s.level, s."parentSpaceId" AS parent, c."createdDate" AS lead_since
  FROM credential c JOIN actor a ON a.id=c."actorId" AND a.type::text='organization' JOIN space s ON s.id::text=c."resourceID"
 WHERE c.type='space-lead' AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=c."resourceID");
\echo === before: organization leads who are not member of the space, by level
SELECT 'L' || level AS level, count(*) AS leads, count(DISTINCT actor) AS organizations, count(DISTINCT space_id) AS spaces FROM ol_fix GROUP BY 1 ORDER BY 1;
\echo === R1: organizations get the member role of that subspace (production: 92 in subspaces on the first run, 28 top-level on the second; acceptance of 11-11: 45)
INSERT INTO credential (id, "createdDate", "updatedDate", version, "resourceID", type, issuer, expires, "actorId")
SELECT uuid_generate_v4(), f.lead_since, f.lead_since, 1, f.space_id::text, 'space-member', NULL, NULL, f.actor FROM ol_fix f;
\echo === check 1: the rule on the repaired state. Expected: 0 and 0
SELECT count(*) FILTER (WHERE s.level>0) AS organization_leads_without_member_in_subspaces, count(*) FILTER (WHERE s.level=0) AS in_top_level_spaces
  FROM credential c JOIN actor a ON a.id=c."actorId" AND a.type::text='organization' JOIN space s ON s.id::text=c."resourceID"
 WHERE c.type='space-lead' AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=c."resourceID");
\echo === check 2: only what was meant to change changed. Expected: 0 gone; added = cases; 0 not meant; 0 changed; 0 pairs twice
SELECT (SELECT count(*) FROM ol_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) AS rows_gone,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM ol_cred o WHERE o.id=n.id)) AS rows_added,
       (SELECT count(*) FROM ol_fix) AS cases,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM ol_cred o WHERE o.id=n.id) AND (n.type<>'space-member' OR NOT EXISTS (SELECT 1 FROM ol_fix f WHERE f.actor=n."actorId" AND f.space_id::text=n."resourceID"))) AS added_not_meant,
       (SELECT count(*) FROM credential n JOIN ol_cred o ON o.id=n.id WHERE to_jsonb(n) IS DISTINCT FROM to_jsonb(o)) AS rows_changed,
       (SELECT count(*) FROM (SELECT 1 FROM credential m JOIN ol_fix f ON f.actor=m."actorId" AND f.space_id::text=m."resourceID" WHERE m.type='space-member' GROUP BY m."actorId",m."resourceID" HAVING count(*)>1) d) AS member_pairs_twice_among_the_cases;
\echo === check 3: the added rows have the shape of the member rows that were there (expected: true, or empty when nothing was added)
SELECT bool_and(n.issuer IS NULL AND n.expires IS NULL AND n.version IN (SELECT DISTINCT version FROM ol_cred WHERE type='space-member')) AS same_shape FROM credential n WHERE NOT EXISTS (SELECT 1 FROM ol_cred o WHERE o.id=n.id);
\echo === check 4: organizations now member of a subspace and not of its parent, made by this repair (context: allowed by the ruling of 2026-11-19)
SELECT 'L' || f.level AS level, count(*) AS added_members, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM ol_cred m WHERE m."actorId"=f.actor AND m.type='space-member' AND m."resourceID"=f.parent::text)) AS not_member_of_the_parent FROM ol_fix f WHERE f.level>0 GROUP BY 1 ORDER BY 1;
\echo === organization lead complete done. No authorization reset needed.
