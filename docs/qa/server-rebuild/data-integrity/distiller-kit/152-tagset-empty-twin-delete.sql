-- 152-tagset-empty-twin-delete.sql: a profile that holds a tag set name twice, with tags in exactly one of the two,
--   loses the EMPTY twin (QA register C9, guard C9 G5), 2026-12-04.
-- Sanctioned by the QA lead 2026-12-04 for production (1 profile there, a post template; lists 151 and 151b). Holds no names.
-- What is wrong: the server finds the tag set of a profile by name and ignores case (profile.resolver.fields.ts, Release 84),
--   so both sets match and it shows whichever comes first. The order is not fixed: the tags show on one read and not on
--   another. With the empty twin gone, only the set that holds the tags is left.
-- R1 a pair is repaired only when it is CLEAR: exactly two sets with that name (case ignored) on the profile, exactly one
--    holds tags, the other is empty, both have the same type and the same tag set template (or none).
--    The empty set is deleted with its authorization policy.
-- R2 the kept set gets the name 'default' when its name is 'default' in another spelling (the shape the healthy rows have).
-- NEVER ON DOUBT: pairs where both sets are empty are KEPT (ruling: no reader sees a difference) and counted. Pairs where both
--    hold tags, three or more sets, or the types or templates differ are KEPT and counted: a person looks.
-- R0 stops when the number of pairs to repair is above :max_pairs (default 10): that many is not this defect, a person looks.
-- Prints counts only. No authorization reset is needed.
-- touches: tagset authorization_policy
-- usage: through 74-apply-repairs.sh (one transaction). Another limit: psql -v max_pairs=20
\set ON_ERROR_STOP on
\pset footer off
\if :{?max_pairs} \else \set max_pairs 10 \endif
SELECT set_config('tw.max', :'max_pairs', false) \g /dev/null
\echo === tag set empty twin: image of tagset and of the policies before the repair
CREATE TEMP TABLE tw_tag AS SELECT * FROM tagset;
CREATE TEMP TABLE tw_pol AS SELECT id FROM authorization_policy;
CREATE TEMP TABLE tw_pair AS
SELECT t."profileId" AS pid, lower(t.name) AS n, count(*) AS sets, count(*) FILTER (WHERE coalesce(t.tags,'')<>'') AS filled,
       count(DISTINCT t.type) AS types, count(DISTINCT coalesce(t."tagsetTemplateId"::text,'-')) AS templates
  FROM tagset t WHERE t."profileId" IS NOT NULL GROUP BY 1,2 HAVING count(*)>1;
CREATE TEMP TABLE tw_fix AS SELECT pid, n FROM tw_pair WHERE sets=2 AND filled=1 AND types=1 AND templates=1;
CREATE TEMP TABLE tw_del AS SELECT t.id, t."authorizationId" AS pol FROM tagset t JOIN tw_fix f ON f.pid=t."profileId" AND f.n=lower(t.name) WHERE coalesce(t.tags,'')='';
CREATE TEMP TABLE tw_keep AS SELECT t.id FROM tagset t JOIN tw_fix f ON f.pid=t."profileId" AND f.n=lower(t.name) WHERE coalesce(t.tags,'')<>'';
\echo === before: profiles with a tag set name twice (to_repair loses the empty twin; the rest is kept)
SELECT count(*) AS doubled, count(*) FILTER (WHERE filled=0) AS kept_both_empty, (SELECT count(*) FROM tw_fix) AS to_repair,
       count(*) FILTER (WHERE filled>1) AS kept_both_hold_tags,
       count(*) FILTER (WHERE filled=1 AND (sets<>2 OR types<>1 OR templates<>1)) AS kept_not_clear
  FROM tw_pair;
\echo === R0: stop when a case needs a person (expected: no error)
DO $$ BEGIN
  IF (SELECT count(*) FROM tw_fix) > current_setting('tw.max')::int THEN
    RAISE EXCEPTION 'pairs with tags in one set: %, above the limit %: a person looks before any row is written', (SELECT count(*) FROM tw_fix), current_setting('tw.max');
  END IF;
  IF (SELECT count(*) FROM tw_del) <> (SELECT count(*) FROM tw_fix) OR (SELECT count(*) FROM tw_keep) <> (SELECT count(*) FROM tw_fix) THEN
    RAISE EXCEPTION 'tag set empty twin: the sets found do not make one empty and one filled set per pair';
  END IF;
  IF EXISTS (SELECT 1 FROM tw_del d JOIN tagset o ON o."authorizationId"=d.pol AND o.id<>d.id) THEN
    RAISE EXCEPTION 'tag set empty twin: a policy of an empty twin is used by another tag set';
  END IF;
END $$;
\echo === R1: the empty twin and its policy (production copy of 2026-12-01: DELETE 1 and DELETE 1; acceptance: 0 and 0)
DELETE FROM tagset t USING tw_del d WHERE t.id=d.id;
DELETE FROM authorization_policy p USING tw_del d WHERE p.id=d.pol;
\echo === R2: the kept set is named default in the usual spelling (0 or 1 on the production copy)
UPDATE tagset t SET name='default' FROM tw_keep k WHERE t.id=k.id AND lower(t.name)='default' AND t.name<>'default';
\echo === check 1: the rule on the repaired state. Expected: 0 clear pairs left, every repaired profile has one set of that name, with tags
SELECT (SELECT count(*) FROM (SELECT 1 FROM tagset t WHERE t."profileId" IS NOT NULL GROUP BY t."profileId", lower(t.name)
                               HAVING count(*)=2 AND count(*) FILTER (WHERE coalesce(t.tags,'')<>'')=1 AND count(DISTINCT t.type)=1 AND count(DISTINCT coalesce(t."tagsetTemplateId"::text,'-'))=1) x) AS clear_pairs_left,
       (SELECT count(*) FROM tw_fix f WHERE (SELECT count(*) FROM tagset t WHERE t."profileId"=f.pid AND lower(t.name)=f.n AND coalesce(t.tags,'')<>'')<>1
                                         OR (SELECT count(*) FROM tagset t WHERE t."profileId"=f.pid AND lower(t.name)=f.n)<>1) AS repaired_profiles_not_one_filled_set;
\echo === check 2: only what was meant to change changed. Expected: gone = meant, 0, 0, 0, tags_changed 0
SELECT (SELECT count(*) FROM tw_del) AS meant,
       (SELECT count(*) FROM tw_tag o WHERE NOT EXISTS (SELECT 1 FROM tagset n WHERE n.id=o.id)) AS gone,
       (SELECT count(*) FROM tw_tag o WHERE NOT EXISTS (SELECT 1 FROM tagset n WHERE n.id=o.id) AND (o.id NOT IN (SELECT id FROM tw_del) OR coalesce(o.tags,'')<>'')) AS gone_not_meant,
       (SELECT count(*) FROM tagset n WHERE NOT EXISTS (SELECT 1 FROM tw_tag o WHERE o.id=n.id)) AS added,
       (SELECT count(*) FROM tagset n JOIN tw_tag o ON o.id=n.id WHERE (to_jsonb(n) - 'name') IS DISTINCT FROM (to_jsonb(o) - 'name')) AS changed_other_than_name,
       (SELECT count(*) FROM tagset n JOIN tw_tag o ON o.id=n.id WHERE n.name<>o.name) AS renamed,
       (SELECT count(*) FROM tagset n JOIN tw_tag o ON o.id=n.id WHERE n.name<>o.name AND (n.id NOT IN (SELECT id FROM tw_keep) OR lower(n.name)<>lower(o.name))) AS renamed_not_meant,
       (SELECT count(*) FROM tagset n JOIN tw_tag o ON o.id=n.id WHERE n.tags IS DISTINCT FROM o.tags) AS tags_changed;
\echo === check 3: policies. Expected: gone = the policies of the empty twins, 0 not meant, 0 tag sets left without their policy
SELECT (SELECT count(*) FROM tw_del WHERE pol IS NOT NULL) AS meant,
       (SELECT count(*) FROM tw_pol o WHERE NOT EXISTS (SELECT 1 FROM authorization_policy n WHERE n.id=o.id)) AS gone,
       (SELECT count(*) FROM tw_pol o WHERE NOT EXISTS (SELECT 1 FROM authorization_policy n WHERE n.id=o.id) AND o.id NOT IN (SELECT pol FROM tw_del WHERE pol IS NOT NULL)) AS gone_not_meant,
       (SELECT count(*) FROM tagset n JOIN tw_tag o ON o.id=n.id WHERE o."authorizationId" IS NOT NULL AND n."authorizationId" IS NULL) AS tag_sets_that_lost_their_policy;
DO $$ BEGIN
  IF (SELECT count(*) FROM tw_tag o WHERE NOT EXISTS (SELECT 1 FROM tagset n WHERE n.id=o.id)) <> (SELECT count(*) FROM tw_del)
     OR EXISTS (SELECT 1 FROM tw_tag o WHERE NOT EXISTS (SELECT 1 FROM tagset n WHERE n.id=o.id) AND coalesce(o.tags,'')<>'')
     OR EXISTS (SELECT 1 FROM tagset n JOIN tw_tag o ON o.id=n.id WHERE n.tags IS DISTINCT FROM o.tags)
     OR EXISTS (SELECT 1 FROM tagset n JOIN tw_tag o ON o.id=n.id WHERE o."authorizationId" IS NOT NULL AND n."authorizationId" IS NULL) THEN
    RAISE EXCEPTION 'tag set empty twin: the rows written are not the rows meant';
  END IF;
END $$;
\echo === tag set empty twin done
