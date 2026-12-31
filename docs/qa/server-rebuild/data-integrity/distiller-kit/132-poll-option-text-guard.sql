-- 132-poll-option-text-guard.sql: polls where two or more options carry the same text. INFORMATION ONLY, never a fault.
-- Reads only, counts only: no poll title and no option text is printed.   psql -d <alkemio_db> -X -f 132-poll-option-text-guard.sql
-- Why it is not a fault: the polls spec of the server allows it. specs/038-community-polls/spec.md (edge cases):
-- the creator is warned that two options have identical text and may create the poll all the same. data-model.md:
-- "Duplicate option texts: warn but allow". The database has no uniqueness rule on the text (only poll + sortOrder).
-- The server compares without regard to upper and lower case (poll.service.ts); this guard does the same.
-- Why it is counted: the schema of the new server asked for a unique option text per poll and its copy stopped on
-- these rows (CTO, 2026-11-22). QA lead 2026-11-23: the requirement says the texts need not be unique, so no guard
-- fails on it and no repair exists. The number is printed at every run so that nobody is surprised again.
-- Nothing here changes with a distiller run: the distiller does not touch polls.
\pset footer off
CREATE TEMP TABLE g132 AS
SELECT o."pollId" AS poll, lower(o.text) AS t, count(*) AS n, array_agg(o.id::text) AS ids
  FROM poll_option o GROUP BY 1, 2 HAVING count(*)>1;
\echo --- L132 G1 polls with options of identical text: allowed by the polls spec, information only
SELECT (SELECT count(DISTINCT poll) FROM g132) AS polls, (SELECT count(*) FROM g132) AS groups_of_identical_text,
       (SELECT coalesce(sum(n),0) FROM g132) AS options_in_them,
       (SELECT count(*) FROM poll_vote v WHERE EXISTS (SELECT 1 FROM g132 g WHERE g.poll=v."pollId" AND v."selectedOptionIds" ?| g.ids)) AS votes_that_chose_one_of_them,
       (SELECT count(*) FROM poll) AS polls_in_all;
\echo --- L132 G2 is it still being made: such polls by the month they were made, information only
SELECT to_char(p."createdDate",'YYYY-MM') AS made_in, count(*) AS polls FROM poll p WHERE p.id IN (SELECT poll FROM g132) GROUP BY 1 ORDER BY 1;
