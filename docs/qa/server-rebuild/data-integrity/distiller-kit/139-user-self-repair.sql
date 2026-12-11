-- 139-user-self-repair.sql: users who hold no 'user-self' credential get it (QA register A8, guard A8 G4), 2026-12-01.
-- Sanctioned by the QA lead 2026-11-30 for production (8 users there); this file finds the users by rule and holds no names.
-- What is wrong: the policy of a user carries self-rules (credentialRule-userSelf...) whose criteria ask for a credential
--   of type 'user-self' with resourceID = the user's own id. The credential row is missing, so the rules match nobody:
--   the user cannot open or change the own profile and settings. Cause: the server writes user-self when the profile
--   is saved at creation; these users predate that or the creation stopped half way (server#6763 family).
-- R0 stops when the number of users to repair is above :max_users (default 25): that many is not this defect, a person looks.
-- R1 a user without user-self whose policy carries a self-rule naming the own id gets the credential, in the shape the
--    healthy rows have (version = the most common one, issuer and expires empty, resourceID = own id).
-- NEVER ON DOUBT: a user without user-self whose policy does NOT carry that self-rule is KEPT and counted: the
--    credential would match nothing, a person looks. Only INSERT; no row is updated or deleted. Users are never deleted.
-- Prints counts only. No authorization reset is needed: the rules are in the policies already.
-- touches: credential
-- usage: through 74-apply-repairs.sh (one transaction). Another limit: psql -v max_users=40
\set ON_ERROR_STOP on
\pset footer off
\if :{?max_users} \else \set max_users 25 \endif
SELECT set_config('us.max', :'max_users', false) \g /dev/null
\echo === user-self repair: image of credential before the repair
CREATE TEMP TABLE us_cred AS SELECT * FROM credential;
CREATE TEMP TABLE us_all AS
SELECT a.id AS uid, a."authorizationId" AS pid,
       EXISTS (SELECT 1 FROM authorization_policy p, jsonb_array_elements(p."credentialRules") x
                WHERE p.id=a."authorizationId" AND x->>'name' LIKE 'credentialRule-userSelf%'
                  AND EXISTS (SELECT 1 FROM jsonb_array_elements(x->'criterias') k WHERE k->>'type'='user-self' AND k->>'resourceID'=a.id::text)) AS has_rule
  FROM "user" u JOIN actor a ON a.id=u.id
 WHERE NOT EXISTS (SELECT 1 FROM credential c WHERE c."actorId"=a.id AND c.type::text='user-self');
CREATE TEMP TABLE us_fix AS SELECT * FROM us_all WHERE has_rule;
\echo === before: users without user-self (to_repair gets the credential; kept_for_a_person has no self-rule in the policy)
SELECT (SELECT count(*) FROM "user") AS users, count(*) AS without_user_self, count(*) FILTER (WHERE has_rule) AS to_repair, count(*) FILTER (WHERE NOT has_rule) AS kept_for_a_person FROM us_all;
\echo === R0: stop when a case needs a person (expected: no error)
DO $$ BEGIN
  IF (SELECT count(*) FROM us_fix) > current_setting('us.max')::int THEN
    RAISE EXCEPTION 'users without user-self: %, above the limit %: a person looks before any row is written', (SELECT count(*) FROM us_fix), current_setting('us.max');
  END IF;
END $$;
\echo === R1: the missing credential (production of 2026-12-01: INSERT 8; acceptance: INSERT 0)
INSERT INTO credential (id, "createdDate", "updatedDate", version, "resourceID", type, issuer, expires, "actorId")
SELECT gen_random_uuid(), now(), now(), coalesce((SELECT mode() WITHIN GROUP (ORDER BY version) FROM us_cred WHERE type::text='user-self'), 1),
       f.uid::text, 'user-self', NULL, NULL, f.uid FROM us_fix f;
\echo === check 1: the rule on the repaired state. Expected: users_without_user_self = kept_for_a_person above
SELECT count(*) AS users_without_user_self FROM "user" u WHERE NOT EXISTS (SELECT 1 FROM credential c WHERE c."actorId"=u.id AND c.type::text='user-self');
\echo === check 2: only what was meant to change changed. Expected: added = meant, 0, 0, 0
SELECT (SELECT count(*) FROM us_fix) AS meant,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM us_cred o WHERE o.id=n.id)) AS added,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM us_cred o WHERE o.id=n.id)
          AND (n.type::text<>'user-self' OR n."actorId" NOT IN (SELECT uid FROM us_fix) OR n."resourceID"<>n."actorId"::text)) AS added_not_meant,
       (SELECT count(*) FROM us_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) AS gone,
       (SELECT count(*) FROM credential n JOIN us_cred o ON o.id=n.id WHERE n IS DISTINCT FROM o) AS changed;
\echo === check 3: the new rows have the shape of the healthy ones. Expected: 0
SELECT count(*) AS new_rows_with_another_shape FROM credential n
 WHERE NOT EXISTS (SELECT 1 FROM us_cred o WHERE o.id=n.id)
   AND (n.issuer IS NOT NULL OR n.expires IS NOT NULL OR n."resourceID"<>n."actorId"::text);
DO $$ BEGIN
  IF (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM us_cred o WHERE o.id=n.id)) <> (SELECT count(*) FROM us_fix)
     OR EXISTS (SELECT 1 FROM us_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) THEN
    RAISE EXCEPTION 'user-self repair: the rows written are not the rows meant';
  END IF;
END $$;
