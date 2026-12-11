-- 154-subspace-member-complete.sql: a USER who holds a role in a sub-subspace (L2) and is member of the top-level
--   space (L0), but not member of the subspace above (L1), gets the member role of that L1. A user who is lead of a
--   subspace and not member of it gets the member role too, where the user is member of the L0.
-- Ruled by product on 2026-12-04: "complete" (shape R2 of list 138 and the one lead left by repair 146:
--   production copy 34 roles, 4 users, 17 sub-subspaces, all parents public; 1 lead).
-- This is the opposite of 99-membership-rule-repair.sql for shape R2 (99 removes). Run this INSTEAD of 99 for R2.
-- R1 member of the L1 above: one row per user and L1, dated as the user's oldest role in the sub-subspaces below it.
-- R2 member of the subspace itself for a user who is lead of it (L1 or L2) and not member, dated as the lead role.
--    For an L2 this also gives the member role of the L1 above when it is missing (through R1).
-- ONLY where the user is member of the top-level space. A user who is NOT member of the L0 is LEFT and counted: that is
--    shape R1 of list 138, which product has not ruled.
-- Only INSERT; no row is updated or deleted. Users are never deleted. Organizations are not touched (144 does those).
-- No authorization reset is needed for the role itself: rules name credentials.
-- touches: credential
\set ON_ERROR_STOP on
\pset footer off
\echo === subspace member complete: image before
CREATE TEMP TABLE sm_cred AS SELECT * FROM credential;
CREATE TEMP TABLE sm_h AS
SELECT c.id AS cid, c.type::text AS t, c."actorId" AS u, c."createdDate" AS since, s.id AS sid, s.level, s."parentSpaceId" AS p, s."levelZeroSpaceID" AS l0,
       EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=s."levelZeroSpaceID"::text) AS member_l0,
       EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=s.id::text) AS member_here,
       s.level=2 AND NOT EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=s."parentSpaceId"::text) AS no_member_above
  FROM credential c JOIN actor a ON a.id=c."actorId" AND a.type::text='user' JOIN space s ON s.id::text=c."resourceID" AND s.level>0
 WHERE c.type::text IN ('space-member','space-lead','space-admin');
-- R2 cases: lead, not member here, member of the L0
CREATE TEMP TABLE sm_here AS SELECT u, sid, min(since) AS since FROM sm_h WHERE t='space-lead' AND NOT member_here AND member_l0 GROUP BY 1,2;
-- R1 cases: any role in an L2 (member there, or made member there by R2), member of the L0, not member of the L1 above
CREATE TEMP TABLE sm_above AS
SELECT u, p AS sid, min(since) AS since FROM sm_h
 WHERE level=2 AND no_member_above AND member_l0 AND (member_here OR (u, sid) IN (SELECT u, sid FROM sm_here))
   AND (u, p) NOT IN (SELECT u, sid FROM sm_here)   -- lead of that L1 too: R2 gives the member role already
 GROUP BY 1,2;
\echo === before (production copy of 2026-12-04: 34 roles of 4 users in 17 sub-subspaces; 1 lead)
SELECT count(*) FILTER (WHERE level=2 AND no_member_above AND member_l0 AND member_here) AS roles_in_l2_without_member_of_l1,
       count(DISTINCT u) FILTER (WHERE level=2 AND no_member_above AND member_l0 AND member_here) AS users,
       count(DISTINCT sid) FILTER (WHERE level=2 AND no_member_above AND member_l0 AND member_here) AS sub_subspaces,
       (SELECT count(*) FROM sm_above) AS l1_member_roles_to_add,
       (SELECT count(*) FROM sm_here) AS leads_to_complete,
       count(*) FILTER (WHERE t='space-lead' AND NOT member_here AND NOT member_l0) AS leads_left_user_not_member_of_l0,
       count(*) FILTER (WHERE NOT member_l0) AS roles_left_user_not_member_of_l0
  FROM sm_h;
\echo === the L1 subspaces that get members, by privacy (product ruled on public parents; a private one here is new, read it)
SELECT coalesce(s.settings->'privacy'->>'mode','?') AS l1_privacy, count(*) AS member_roles_to_add, count(DISTINCT a.u) AS users, count(DISTINCT a.sid) AS l1_subspaces
  FROM sm_above a JOIN space s ON s.id=a.sid GROUP BY 1 ORDER BY 1;
\echo === R0: stop when a case needs a person (expected: no error)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM sm_above a JOIN space s ON s.id=a.sid WHERE s.level<>1) THEN RAISE EXCEPTION 'subspace member complete: a space above is not an L1'; END IF;
  IF (SELECT count(DISTINCT u) FROM (SELECT u FROM sm_above UNION SELECT u FROM sm_here) x) > 25 THEN
    RAISE EXCEPTION 'subspace member complete: more than 25 users: that is not the ruled case, a person looks';
  END IF;
END $$;
\echo === R2: the member role of the subspace for its lead
INSERT INTO credential (id, "createdDate", "updatedDate", version, "resourceID", type, issuer, expires, "actorId")
SELECT uuid_generate_v4(), f.since, f.since, 1, f.sid::text, 'space-member', NULL, NULL, f.u FROM sm_here f;
\echo === R1: the member role of the L1 above
INSERT INTO credential (id, "createdDate", "updatedDate", version, "resourceID", type, issuer, expires, "actorId")
SELECT uuid_generate_v4(), f.since, f.since, 1, f.sid::text, 'space-member', NULL, NULL, f.u FROM sm_above f;
\echo === check 1: the rule on the repaired state. Expected: 0, and the two "left" counts of above
SELECT count(*) FILTER (WHERE x.level=2 AND ml0 AND mh AND NOT ma) AS roles_in_l2_without_member_of_l1,
       count(*) FILTER (WHERE x.t='space-lead' AND NOT mh AND ml0) AS leads_without_member_user_member_of_l0,
       count(*) FILTER (WHERE x.t='space-lead' AND NOT mh AND NOT ml0) AS leads_left_user_not_member_of_l0
  FROM (SELECT c.type::text AS t, s.level,
               EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=s."levelZeroSpaceID"::text) AS ml0,
               EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=s.id::text) AS mh,
               EXISTS (SELECT 1 FROM credential m WHERE m."actorId"=c."actorId" AND m.type='space-member' AND m."resourceID"=s."parentSpaceId"::text) AS ma
          FROM credential c JOIN actor a ON a.id=c."actorId" AND a.type::text='user' JOIN space s ON s.id::text=c."resourceID" AND s.level>0
         WHERE c.type::text IN ('space-member','space-lead','space-admin')) x;
\echo === check 2: only what was meant to change changed. Expected: 0 gone; added = cases; 0 not meant; 0 changed; 0 pairs twice
SELECT (SELECT count(*) FROM sm_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id)) AS rows_gone,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM sm_cred o WHERE o.id=n.id)) AS rows_added,
       (SELECT count(*) FROM sm_above) + (SELECT count(*) FROM sm_here) AS cases,
       (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM sm_cred o WHERE o.id=n.id)
          AND (n.type<>'space-member' OR NOT EXISTS (SELECT 1 FROM (SELECT u, sid FROM sm_above UNION ALL SELECT u, sid FROM sm_here) f WHERE f.u=n."actorId" AND f.sid::text=n."resourceID"))) AS added_not_meant,
       (SELECT count(*) FROM credential n JOIN sm_cred o ON o.id=n.id WHERE to_jsonb(n) IS DISTINCT FROM to_jsonb(o)) AS rows_changed,
       (SELECT count(*) FROM (SELECT 1 FROM credential m JOIN (SELECT u, sid FROM sm_above UNION SELECT u, sid FROM sm_here) f ON f.u=m."actorId" AND f.sid::text=m."resourceID"
                               WHERE m.type='space-member' GROUP BY m."actorId", m."resourceID" HAVING count(*)>1) d) AS member_pairs_twice_among_the_cases;
\echo === check 3: every user who got a role is member of the top-level space, and the added rows have the usual shape (expected: 0 and true, or empty when nothing was added)
SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM credential m JOIN space s ON s.id::text=n."resourceID" WHERE m."actorId"=n."actorId" AND m.type='space-member' AND m."resourceID"=s."levelZeroSpaceID"::text)) AS added_for_a_user_not_member_of_l0,
       bool_and(n.issuer IS NULL AND n.expires IS NULL AND n.version IN (SELECT DISTINCT version FROM sm_cred WHERE type='space-member')) AS same_shape
  FROM credential n WHERE NOT EXISTS (SELECT 1 FROM sm_cred o WHERE o.id=n.id);
DO $$ BEGIN
  IF (SELECT count(*) FROM credential n WHERE NOT EXISTS (SELECT 1 FROM sm_cred o WHERE o.id=n.id)) <> (SELECT count(*) FROM sm_above) + (SELECT count(*) FROM sm_here)
     OR EXISTS (SELECT 1 FROM sm_cred o WHERE NOT EXISTS (SELECT 1 FROM credential n WHERE n.id=o.id))
     OR EXISTS (SELECT 1 FROM credential m JOIN (SELECT u, sid FROM sm_above UNION SELECT u, sid FROM sm_here) f ON f.u=m."actorId" AND f.sid::text=m."resourceID"
                 WHERE m.type='space-member' GROUP BY m."actorId", m."resourceID" HAVING count(*)>1) THEN
    RAISE EXCEPTION 'subspace member complete: the rows written are not the rows meant';
  END IF;
END $$;
\echo === subspace member complete done
