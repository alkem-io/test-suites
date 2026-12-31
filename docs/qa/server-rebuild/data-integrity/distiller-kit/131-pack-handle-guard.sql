-- 131-pack-handle-guard.sql: innovation packs that share one handle (finding B1, the CTO's HUB01; ruled 2026-11-23).
-- Reads only, counts only: no handle and no name is printed.   psql -d <alkemio_db> -X -f 131-pack-handle-guard.sql
-- Repair: 130-pack-handle-repair.sql. In every group one pack keeps the handle: a pack with templates before a pack
-- without, the older one between equals. The others get the handle plus -1, -2, ...
-- PRODUCTION (QA lead 2026-11-23): read this guard on the production data BEFORE the repair runs there, and have a
-- person look at the packs of every group. G3 above 0 means the ruling does not decide a group: the repair stops.
-- G4 above 0 means a pack with templates would lose its address by age alone. Only then set PACK_HANDLES_CHECKED=yes.
-- The server checks a free handle since 2025-02-13 (#4883), the database has no uniqueness rule: G5 shows whether
-- new twins are still being made.
\pset footer off
CREATE TEMP TABLE g131 AS
SELECT p.id, lower(p."nameID") AS h, p."createdDate" AS made, p."accountId" AS acc,
       (SELECT count(*) FROM template t WHERE t."templatesSetId"=p."templatesSetId") AS templates
  FROM innovation_pack p;
CREATE TEMP TABLE g131g AS SELECT * FROM g131 WHERE h IN (SELECT h FROM g131 GROUP BY 1 HAVING count(*)>1);
\echo --- L131 G1 innovation packs that share a handle with another pack (expect 0 after repair 130)
SELECT count(*) AS packs_that_share_a_handle, count(DISTINCT h) AS handles_shared FROM g131g;
\echo --- L131 G2 the groups, by whether their packs sit in one account or in several (reads nothing after repair 130)
SELECT CASE WHEN accounts>1 THEN 'several accounts' ELSE 'one account' END AS group_spans, count(*) AS groups, sum(n) AS packs
  FROM (SELECT h, count(*) n, count(DISTINCT acc) accounts FROM g131g GROUP BY 1) x GROUP BY 1 ORDER BY 1;
\echo --- L131 G3 groups where more than one pack holds templates: the ruling does not decide them, repair 130 stops, FOR A PERSON (expect 0)
SELECT count(*) AS groups_not_decided FROM (SELECT 1 FROM g131g WHERE templates>0 GROUP BY h HAVING count(*)>1) x;
\echo --- L131 G4 what repair 130 would do: packs renamed, and how many of them hold templates (the second number must be 0)
WITH r AS (SELECT *, row_number() OVER (PARTITION BY h ORDER BY (templates>0) DESC, made, id) rn FROM g131g)
SELECT count(*) FILTER (WHERE rn>1) AS packs_that_would_be_renamed, count(*) FILTER (WHERE rn>1 AND templates>0) AS of_them_with_templates,
       count(*) FILTER (WHERE rn=1 AND templates>0) AS keepers_with_templates, count(*) FILTER (WHERE rn=1) AS keepers, (SELECT count(*) FROM g131) AS packs_in_all
  FROM r;
\echo --- L131 G5 is it still being made: later packs of a group, by the month they were made (reads nothing after repair 130)
WITH r AS (SELECT *, row_number() OVER (PARTITION BY h ORDER BY made, id) rn FROM g131g)
SELECT to_char(made,'YYYY-MM') AS made_in, count(*) AS later_packs_of_a_group FROM r WHERE rn>1 GROUP BY 1 ORDER BY 1;
