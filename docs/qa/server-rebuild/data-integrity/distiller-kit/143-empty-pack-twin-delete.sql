-- 143-empty-pack-twin-delete.sql: innovation packs that share one handle and hold NO templates are deleted.
-- Ruled in the call of the QA lead with the product lead on 2026-12-03, on the two production packs of list 142:
-- "directly delete these innovation packs". Replaces 130-pack-handle-repair.sql for these groups (130 renames).
-- Run it only through rehearse-repair.sh (BEGIN ... ROLLBACK) or 74-apply-repairs.sh (on a distill_ database).
-- The rule: a GROUP of packs that share a handle (lower case) in which NO pack holds a template: every pack of the
-- group is deleted. A group in which a pack holds templates is NOT touched here: that stays with 130 (rename).
-- Production (list 142 of 2026-12-03): 1 group of 2 packs, 0 templates. Acceptance: 7 groups, 15 packs.
-- What is deleted with a pack, as the server does on a pack delete: its profile with visuals, references, tag sets,
-- location and storage bucket, the file rows of that bucket (rows only: file storage is not touched), its empty
-- templates set, and the authorization policy of each of these.
-- R0 stops when a case needs a person: a pack to delete that holds a template (cannot be, checked again), a file of
--    it that a signing attempt or an office document names, a templates set of it that a templates manager names.
-- Handles are not printed: the checks print counts only. Never deletes a pack that holds templates. No user is touched.
-- No authorization reset is needed: the rows and their policies go together.
-- touches: innovation_pack,profile,visual,reference,tagset,location,storage_bucket,file,templates_set,authorization_policy
\set ON_ERROR_STOP on
\pset footer off
\echo === empty pack twin delete: image before
CREATE TEMP TABLE pd_n AS SELECT (SELECT count(*) FROM innovation_pack) AS packs, (SELECT count(*) FROM template) AS templates, (SELECT count(*) FROM profile) AS profiles, (SELECT count(*) FROM authorization_policy) AS policies;
CREATE TEMP TABLE pd_pack AS
SELECT p.id, lower(p."nameID") AS h, p."profileId" AS profile_id, p."templatesSetId" AS set_id, p."authorizationId" AS auth_id
  FROM innovation_pack p
 WHERE lower(p."nameID") IN (SELECT lower(g."nameID") FROM innovation_pack g GROUP BY 1
        HAVING count(*)>1 AND sum((SELECT count(*) FROM template t WHERE t."templatesSetId"=g."templatesSetId"))=0);
CREATE TEMP TABLE pd_prof AS SELECT pr.id, pr."authorizationId" AS auth_id, pr."locationId" AS loc_id, pr."storageBucketId" AS bucket_id FROM profile pr WHERE pr.id IN (SELECT profile_id FROM pd_pack);
CREATE TEMP TABLE pd_file AS SELECT f.id, f."authorizationId" AS auth_id, f."tagsetId" AS tagset_id FROM file f WHERE f."storageBucketId" IN (SELECT bucket_id FROM pd_prof);
CREATE TEMP TABLE pd_tag AS SELECT t.id, t."authorizationId" AS auth_id FROM tagset t WHERE t."profileId" IN (SELECT id FROM pd_prof) OR t.id IN (SELECT tagset_id FROM pd_file);
CREATE TEMP TABLE pd_auth AS
SELECT auth_id AS id FROM pd_pack UNION SELECT auth_id FROM pd_prof UNION SELECT auth_id FROM pd_file UNION SELECT auth_id FROM pd_tag
UNION SELECT v."authorizationId" FROM visual v WHERE v."profileId" IN (SELECT id FROM pd_prof)
UNION SELECT r."authorizationId" FROM reference r WHERE r."profileId" IN (SELECT id FROM pd_prof)
UNION SELECT b."authorizationId" FROM storage_bucket b WHERE b.id IN (SELECT bucket_id FROM pd_prof)
UNION SELECT s."authorizationId" FROM templates_set s WHERE s.id IN (SELECT set_id FROM pd_pack);
DELETE FROM pd_auth WHERE id IS NULL;
\echo === before: what goes (production of 2026-12-03: 1 group, 2 packs; acceptance: 7 groups, 15 packs, 1 file row)
SELECT (SELECT count(DISTINCT h) FROM pd_pack) AS groups, (SELECT count(*) FROM pd_pack) AS packs, (SELECT count(*) FROM pd_prof) AS profiles,
       (SELECT count(*) FROM visual v WHERE v."profileId" IN (SELECT id FROM pd_prof)) AS visuals, (SELECT count(*) FROM pd_tag) AS tag_sets,
       (SELECT count(*) FROM pd_file) AS file_rows, (SELECT count(*) FROM pd_auth) AS policies;
\echo === R0: stop when a case needs a person (expected: no error)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM template t WHERE t."templatesSetId" IN (SELECT set_id FROM pd_pack)) THEN RAISE EXCEPTION 'a pack to delete holds a template'; END IF;
  IF EXISTS (SELECT 1 FROM templates_manager m WHERE m."templatesSetId" IN (SELECT set_id FROM pd_pack)) THEN RAISE EXCEPTION 'a templates set of a pack to delete is named by a templates manager'; END IF;
  IF EXISTS (SELECT 1 FROM signing_attempt a WHERE a."signedDocumentId" IN (SELECT id FROM pd_file) OR a."snapshotDocumentId" IN (SELECT id FROM pd_file)) THEN RAISE EXCEPTION 'a file of a pack to delete is named by a signing attempt'; END IF;
  IF EXISTS (SELECT 1 FROM collabora_document c WHERE c."documentId" IN (SELECT id FROM pd_file)) THEN RAISE EXCEPTION 'a file of a pack to delete is named by an office document'; END IF;
  IF EXISTS (SELECT 1 FROM pd_auth a WHERE (SELECT count(*) FROM (
       SELECT 1 FROM innovation_pack x WHERE x."authorizationId"=a.id AND x.id NOT IN (SELECT id FROM pd_pack)
       UNION ALL SELECT 1 FROM profile x WHERE x."authorizationId"=a.id AND x.id NOT IN (SELECT id FROM pd_prof)) q)>0) THEN RAISE EXCEPTION 'a policy to delete is shared with a row that stays'; END IF;
END $$;
\echo === R1: the packs and everything they own
DELETE FROM innovation_pack WHERE id IN (SELECT id FROM pd_pack);
DELETE FROM templates_set WHERE id IN (SELECT set_id FROM pd_pack);
DELETE FROM file WHERE id IN (SELECT id FROM pd_file);
DELETE FROM visual WHERE "profileId" IN (SELECT id FROM pd_prof);
DELETE FROM reference WHERE "profileId" IN (SELECT id FROM pd_prof);
DELETE FROM tagset WHERE id IN (SELECT id FROM pd_tag);
DELETE FROM profile WHERE id IN (SELECT id FROM pd_prof);
DELETE FROM location WHERE id IN (SELECT loc_id FROM pd_prof);
DELETE FROM storage_bucket WHERE id IN (SELECT bucket_id FROM pd_prof);
DELETE FROM authorization_policy WHERE id IN (SELECT id FROM pd_auth);
\echo === check 1: the rule on the repaired state. Expected: 0 groups of packs that share a handle with no template in the group
SELECT count(*) AS empty_groups_left FROM (SELECT 1 FROM innovation_pack g GROUP BY lower(g."nameID") HAVING count(*)>1 AND sum((SELECT count(*) FROM template t WHERE t."templatesSetId"=g."templatesSetId"))=0) q;
\echo === check 2: only what was meant went. Expected: packs_gone = packs above, templates_gone 0, profiles_gone = packs above, policies_gone = policies above
SELECT n.packs-(SELECT count(*) FROM innovation_pack) AS packs_gone, n.templates-(SELECT count(*) FROM template) AS templates_gone,
       n.profiles-(SELECT count(*) FROM profile) AS profiles_gone, n.policies-(SELECT count(*) FROM authorization_policy) AS policies_gone FROM pd_n n;
\echo === check 3: nothing left hanging. Expected: all 0
SELECT (SELECT count(*) FROM visual v WHERE v."profileId" IN (SELECT id FROM pd_prof)) AS visuals_left,
       (SELECT count(*) FROM tagset t WHERE t.id IN (SELECT id FROM pd_tag)) AS tag_sets_left,
       (SELECT count(*) FROM file f WHERE f.id IN (SELECT id FROM pd_file)) AS file_rows_left,
       (SELECT count(*) FROM storage_bucket b WHERE b.id IN (SELECT bucket_id FROM pd_prof)) AS buckets_left,
       (SELECT count(*) FROM authorization_policy a WHERE a.id IN (SELECT id FROM pd_auth)) AS policies_left;
\echo === check 4: packs that still share a handle (context: groups with templates, for 130-pack-handle-repair.sql; production expected 0)
SELECT count(*) AS groups_left_for_130 FROM (SELECT 1 FROM innovation_pack GROUP BY lower("nameID") HAVING count(*)>1) q;
\echo === empty pack twin delete done. No authorization reset needed.
