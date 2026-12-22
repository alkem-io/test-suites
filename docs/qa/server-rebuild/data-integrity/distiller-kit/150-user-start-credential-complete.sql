-- 150-user-start-credential-complete.sql: users who miss the 'global-registered' credential or the 'account-admin'
--   credential of their own account get it (QA register A8, guards A8 G4 and C4 G13), 2026-12-04.
-- Sanctioned by the QA lead 2026-12-04 for production (8 users there, none can sign in; list 149). Holds no names.
-- What is wrong: the server gives every user three credentials in one step when the user is made
--   (user.service.authorization.ts grantCredentialsAllUsersReceive, Release 84): global-registered (no target),
--   user-self (target the user), account-admin (target the own account). These users miss one or more. Without
--   global-registered a signed-in user is treated like a visitor by every rule that asks for a registered user.
--   user-self is the job of repair 139; this file completes the other two.
-- R0 stops when the number of users to repair is above :max_users (default 25): that many is not this defect, a person looks.
-- R1 a user without global-registered gets it, in the shape the healthy rows have (resourceID '', issuer and expires empty,
--    version = the most common one).
-- R2 a user without account-admin on the own account gets it, only where that account row exists.
-- NEVER ON DOUBT: a user whose own account row does not exist is KEPT and counted for R2: the credential would name nothing.
--    Only INSERT; no row is updated or deleted. Users are never deleted.
-- Prints counts only. No authorization reset is needed: the rules that ask for these credentials are in the policies already.
-- touches: credential
-- usage: through 74-apply-repairs.sh (one transaction). Another limit: psql -v max_users=40
\set ON_ERROR_STOP on
\pset footer off
\if :{?max_users} \else \set max_users 25 \endif
SELECT set_config('sc.max', :'max_users', false) \g /dev/null
\echo === start credential repair: image of credential before the repair
CREATE TEMP TABLE sc_cred AS SELECT * FROM credential;
CREATE TEMP TABLE sc_all AS
SELECT u.id AS uid, u."accountID" AS acc,
       NOT EXISTS (SELECT 1 FROM credential c WHERE c."actorId"=u.id AND c.type::text='global-registered') AS no_registered,
       NOT EXISTS (SELECT 1 FROM credential c WHERE c."actorId"=u.id AND c.type::text='account-admin' AND c."resourceID"=u."accountID"::text) AS no_admin,
       EXISTS (SELECT 1 FROM account n WHERE n.id=u."accountID") AS account_exists,
       u."authenticationID" IS NOT NULL AS can_sign_in
  FROM "user" u;
CREATE TEMP TABLE sc_reg AS SELECT uid FROM sc_all WHERE no_registered;
CREATE TEMP TABLE sc_adm AS SELECT uid, acc FROM sc_all WHERE no_admin AND account_exists;
\echo === before: users missing a start credential (kept_no_account = admin credential not given, the own account row is gone)
SELECT count(*) AS users, count(*) FILTER (WHERE no_registered) AS without_registered, count(*) FILTER (WHERE no_admin) AS without_admin_of_own_account,
       count(*) FILTER (WHERE no_admin AND NOT account_exists) AS kept_no_account,
       count(*) FILTER (WHERE no_registered OR (no_admin AND account_exists)) AS users_to_repair,
       count(*) FILTER (WHERE (no_registered OR (no_admin AND account_exists)) AND can_sign_in) AS of_those_can_sign_in
  FROM sc_all;
\echo === R0: stop when a case needs a person (expected: no error)
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM (SELECT uid FROM sc_reg UNION SELECT uid FROM sc_adm) x;
  IF n > current_setting('sc.max')::int THEN
    RAISE EXCEPTION 'users missing a start credential: %, above the limit %: a person looks before any row is written', n, current_setting('sc.max');
  END IF;
END $$;
\echo === R1: the missing registered credential (production copy of 2026-12-01: INSERT 8; acceptance: INSERT 0)
INSERT INTO credential (id, "createdDate", "updatedDate", version, "resourceID", type, issuer, expires, "actorId")
SELECT gen_random_uuid(), now(), now(), coalesce((SELECT mode() WITHIN GROUP (ORDER BY version) FROM sc_cred WHERE type::text='global-registered'), 1),
       '', 'global-registered', NULL, NULL, f.uid FROM sc_reg f;
\echo === R2: the missing admin credential of the own account (production copy of 2026-12-01: INSERT 1; acceptance: INSERT 0)
INSERT INTO credential (id, "createdDate", "updatedDate", version, "resourceID", type, issuer, expires, "actorId")
SELECT gen_random_uuid(), now(), now(), coalesce((SELECT mode() WITHIN GROUP (ORDER BY version) FROM sc_cred WHERE type::text='account-admin'), 1),
       f.acc::text, 'account-admin', NULL, NULL, f.uid FROM sc_adm f;
\echo === check 1: the rule on the repaired state. Expected: 0, and without_admin_of_own_account = kept_no_account above
SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM credential c WHERE c."actorId"=u.id AND c.type::text='global-registered')) AS without_registered,
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM credential c WHERE c."actorId"=u.id AND c.type::text='account-admin' AND c."resourceID"=u."accountID"::text)) AS without_admin_of_own_account,
       count(*) FILTER (WHERE (SELECT count(*) FROM credential c WHERE c."actorId"=u.id AND c.type::text='global-registered') > 1) AS registered_more_than_once
  FROM "user" u;
\echo === check 2: only what was meant to change changed. Expected: added = meant, 0, 0, 0
SELECT (SELECT count(*) FROM sc_reg) + (SELECT count(*) FROM sc_adm) AS meant,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM sc_cred o WHERE o.id=n.id)) AS added,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM sc_cred o WHERE o.id=n.id)
          AND NOT ((n.type::text='global-registered' AND n."resourceID"='' AND n."actorId" IN (SELECT uid FROM sc_reg))
                OR (n.type::text='account-admin' AND EXISTS (SELECT 1 FROM sc_adm a WHERE a.uid=n."actorId" AND a.acc::text=n."resourceID")))) AS added_not_meant,
       (SELECT count(*) FROM sc_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) AS gone,
       (SELECT count(*) FROM credential n JOIN sc_cred o ON o.id=n.id WHERE n IS DISTINCT FROM o) AS changed;
\echo === check 3: the new rows have the shape of the healthy ones. Expected: 0
SELECT count(*) AS new_rows_with_another_shape FROM credential n
 WHERE NOT EXISTS (SELECT 1 FROM sc_cred o WHERE o.id=n.id) AND (n.issuer IS NOT NULL OR n.expires IS NOT NULL OR n."resourceID" IS NULL);
\echo === check 4: the new admin credentials name an account that exists and is the own one. Expected: 0
SELECT count(*) AS new_admin_rows_naming_another_account FROM credential n
 WHERE NOT EXISTS (SELECT 1 FROM sc_cred o WHERE o.id=n.id) AND n.type::text='account-admin'
   AND NOT EXISTS (SELECT 1 FROM "user" u JOIN account a ON a.id=u."accountID" WHERE u.id=n."actorId" AND a.id::text=n."resourceID");
DO $$ BEGIN
  IF (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM sc_cred o WHERE o.id=n.id)) <> (SELECT count(*) FROM sc_reg) + (SELECT count(*) FROM sc_adm)
     OR EXISTS (SELECT 1 FROM sc_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id))
     OR EXISTS (SELECT 1 FROM "user" u WHERE NOT EXISTS (SELECT 1 FROM credential c WHERE c."actorId"=u.id AND c.type::text='global-registered')) THEN
    RAISE EXCEPTION 'start credential repair: the rows written are not the rows meant';
  END IF;
END $$;
\echo === start credential repair done
