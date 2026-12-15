-- 130-pack-handle-repair.sql: innovation packs that share one handle (finding B1, rule innovation-pack-duplicate-nameid;
-- the CTO calls it HUB01). Ruled by the QA lead on 2026-11-23.
-- Run it only through rehearse-repair.sh (BEGIN ... ROLLBACK) or 74-apply-repairs.sh (on a distill_ database).
-- What a handle is: the short name of a row that the platform puts into its web address (column "nameID").
-- A pack opens at /innovation-packs/<handle>, a template of it at /innovation-packs/<handle>/<template handle>.
-- What is wrong: two or more packs hold the same handle. The server looks a pack up by its handle and takes one
-- row, with no ordering (innovation.pack.service.ts getInnovationPackByNameIdOrFail). The other packs of the group
-- cannot be opened by their address.
-- How it came: the server checks that a pack handle is free only since 2025-02-13 (server #4883). The database has
-- no uniqueness rule on the column. Every later twin on acceptance was made before that day.
-- The ruling: in every group ONE pack keeps the handle.
--   1. a pack that holds templates goes before a pack that holds none;
--   2. between equals the older pack keeps it (createdDate, then id).
-- Every other pack of the group gets a new handle: the old one (cut to 25 characters) plus -1, -2, ... , the first
-- that no pack holds. This is the way the server makes a handle free (naming.service.ts), and it gives the same
-- result on every run. A handle that a space, organization, virtual contributor, user or hub holds is passed over
-- too: those kinds have their own address, so it would work, but guard C7 G8 counts such pairs and must not rise.
-- A group where MORE THAN ONE pack holds templates is for a person: rule 1 does not decide it. The file STOPS on
-- such a group and writes nothing. On acceptance there are none.
-- PRODUCTION: QA lead 2026-11-23: the packs are LOOKED AT by a person before this repair runs there. Read guard
-- 131-pack-handle-guard.sql on the production data first. The flow runs this file only with PACK_HANDLES_CHECKED=yes.
-- What a rename changes for users: the old address of a renamed pack opens the pack that kept the handle. A direct
-- link to a template of a renamed pack no longer finds it. Nothing else: templates, files, storage and the copies
-- that spaces made of a template hang on ids, not on the handle.
-- The server remembers built addresses per profile for a short time (url.generator.service.cache.ts, ttl 1000). A
-- rename by SQL does not clear that. The distiller makes a new database and restarts the server, so it does not matter there.
-- Never deletes a pack. Handles are not printed: the checks print counts only.
-- Counts are acceptance counts (live reading of 2026-11-20): 20 packs in 9 groups, 11 renamed.
-- touches: innovation_pack
\set ON_ERROR_STOP on
\pset footer off
\echo === pack handle repair: image of innovation_pack before the repair
CREATE TEMP TABLE rp_pack AS SELECT * FROM innovation_pack;
CREATE INDEX ON rp_pack (id); ANALYZE rp_pack;
CREATE TEMP TABLE rp_grp AS
SELECT p.id, lower(p."nameID") AS h, p."createdDate" AS made,
       (SELECT count(*) FROM template t WHERE t."templatesSetId"=p."templatesSetId") AS templates
  FROM innovation_pack p
 WHERE lower(p."nameID") IN (SELECT lower("nameID") FROM innovation_pack GROUP BY 1 HAVING count(*)>1);
CREATE TEMP TABLE rp_rank AS
SELECT g.*, row_number() OVER (PARTITION BY h ORDER BY (templates>0) DESC, made, id) AS rn FROM rp_grp g;
CREATE TEMP TABLE rp_target AS SELECT id, h, made FROM rp_rank WHERE rn>1;

\echo === stop: a group where more than one pack holds templates is not decided by the ruling. The file stops here and writes nothing; a person looks at the packs and renames one by hand first
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM (SELECT 1 FROM rp_grp WHERE templates>0 GROUP BY h HAVING count(*)>1) x;
  IF n > 0 THEN RAISE EXCEPTION 'STOPPED: % group(s) of packs with one handle where more than one pack holds templates. A person decides which pack keeps the handle (guard 131 G3)', n; END IF;
END $$;

\echo === R1: in every group one pack keeps the handle (templates first, then the older one), every other pack gets the handle plus -1, -2, ... (expected on acceptance: 11 packs)
DO $$
DECLARE t record; base text; cand text; i int;
BEGIN
  FOR t IN SELECT id, h FROM rp_target ORDER BY h, made, id LOOP
    base := rtrim(left(t.h, 25), '-'); i := 1; cand := base || '-' || i::text;
    WHILE EXISTS (SELECT 1 FROM innovation_pack x WHERE lower(x."nameID") = cand AND x.id <> t.id)
       OR EXISTS (SELECT 1 FROM actor x WHERE lower(x."nameID") = cand) OR EXISTS (SELECT 1 FROM innovation_hub x WHERE lower(x."nameID") = cand) LOOP
      i := i + 1; cand := base || '-' || i::text;
    END LOOP;
    UPDATE innovation_pack SET "nameID" = cand WHERE id = t.id;
  END LOOP;
END $$;

\echo === check 1: the rule on the repaired state. Expected: handles_held_by_more_than_one_pack 0
SELECT (SELECT count(*) FROM (SELECT 1 FROM innovation_pack GROUP BY lower("nameID") HAVING count(*)>1) x) AS handles_held_by_more_than_one_pack,
       (SELECT count(DISTINCT h) FROM rp_grp) AS groups_before, (SELECT count(*) FROM rp_grp) AS packs_in_groups_before, (SELECT count(*) FROM rp_target) AS packs_renamed;

\echo === check 2: which columns of innovation_pack changed (expected: one line, nameID, as many rows as packs_renamed. Any other line is a fault)
SELECT k.key AS col, count(*) AS changed_rows FROM rp_pack a JOIN innovation_pack b USING (id), jsonb_each(to_jsonb(a)) k WHERE k.value IS DISTINCT FROM to_jsonb(b)->k.key GROUP BY 1 ORDER BY 1;

\echo === check 3: packs gone, packs new, and packs that changed without being a target (expected: 0, 0, 0)
SELECT (SELECT count(*) FROM rp_pack a WHERE NOT EXISTS (SELECT 1 FROM innovation_pack b WHERE b.id=a.id)) AS gone,
       (SELECT count(*) FROM innovation_pack b WHERE NOT EXISTS (SELECT 1 FROM rp_pack a WHERE a.id=b.id)) AS new_packs,
       (SELECT count(*) FROM rp_pack a JOIN innovation_pack b USING (id) WHERE to_jsonb(a) IS DISTINCT FROM to_jsonb(b) AND NOT EXISTS (SELECT 1 FROM rp_target g WHERE g.id=a.id)) AS changed_without_being_a_target;

\echo === check 4: every new handle against the rules. Expected: renamed = passes_server_rule = at_most_28_characters = alone_among_packs = held_by_no_other_kind = old_handle_plus_number
SELECT count(*) AS renamed,
       count(*) FILTER (WHERE b."nameID" ~ '^[a-zA-Z0-9-]+$') AS passes_server_rule,
       count(*) FILTER (WHERE length(b."nameID") <= 28) AS at_most_28_characters,
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM innovation_pack x WHERE lower(x."nameID")=lower(b."nameID") AND x.id<>b.id)) AS alone_among_packs,
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM actor x WHERE lower(x."nameID")=lower(b."nameID")) AND NOT EXISTS (SELECT 1 FROM innovation_hub x WHERE lower(x."nameID")=lower(b."nameID"))) AS held_by_no_other_kind,
       count(*) FILTER (WHERE b."nameID" ~ '-[0-9]+$' AND left(b."nameID", length(rtrim(left(g.h,25),'-'))) = rtrim(left(g.h,25),'-')) AS old_handle_plus_number
  FROM rp_target g JOIN innovation_pack b ON b.id=g.id;

\echo === check 5: the ruling. Expected: groups = one_pack_kept_the_handle; a_templated_pack_was_renamed 0. groups_where_more_than_one_pack_holds_templates 0 (the file stops before R1 otherwise)
SELECT count(DISTINCT r.h) AS groups,
       count(*) FILTER (WHERE r.rn=1 AND lower(b."nameID")=r.h) AS one_pack_kept_the_handle,
       count(*) FILTER (WHERE r.rn>1 AND r.templates>0) AS a_templated_pack_was_renamed,
       (SELECT count(*) FROM (SELECT 1 FROM rp_grp WHERE templates>0 GROUP BY h HAVING count(*)>1) x) AS groups_where_more_than_one_pack_holds_templates,
       count(*) FILTER (WHERE r.rn=1 AND r.templates>0) AS keepers_with_templates,
       count(*) FILTER (WHERE r.rn=1 AND NOT EXISTS (SELECT 1 FROM rp_rank o WHERE o.h=r.h AND o.made<r.made)) AS keepers_that_are_the_oldest
  FROM rp_rank r JOIN innovation_pack b ON b.id=r.id;

\echo === check 6: what hangs on the renamed packs and does not move (expected: every count equal before and after: the file writes innovation_pack only)
SELECT (SELECT count(*) FROM template t JOIN rp_pack p ON p."templatesSetId"=t."templatesSetId" JOIN rp_target g ON g.id=p.id) AS templates_in_renamed_packs,
       (SELECT count(*) FROM rp_target g JOIN rp_pack a ON a.id=g.id JOIN innovation_pack b ON b.id=g.id
         WHERE a."templatesSetId"=b."templatesSetId" AND a."profileId"=b."profileId" AND a."authorizationId"=b."authorizationId" AND a."accountId" IS NOT DISTINCT FROM b."accountId") AS renamed_packs_with_the_same_set_profile_policy_and_account,
       (SELECT count(*) FROM rp_target) AS renamed;

\echo === check 7: stored links to the address of a shared handle (a number is for a person: such a link opens the pack that kept the handle)
WITH hs AS (SELECT DISTINCT h FROM rp_grp)
SELECT (SELECT count(*) FROM reference r JOIN hs ON r.uri ~* ('/innovation-packs/' || hs.h || '(/|$|[?#])')) AS "references",
       (SELECT count(*) FROM link l JOIN hs ON l.uri ~* ('/innovation-packs/' || hs.h || '(/|$|[?#])')) AS links,
       (SELECT count(*) FROM profile p JOIN hs ON p.description ~* ('/innovation-packs/' || hs.h || '([/ ")<?#]|$)')) AS profile_texts;
\echo === pack handle repair done
