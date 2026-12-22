-- 155-space-without-collaboration-delete.sql: a subspace that has NO collaboration (its content part) is removed from
--   the copy with everything it owns (QA register A3, guard A3 G7), 2026-12-04.
-- Ruled by product on 2026-12-04, on the three production subspaces of list 148: "yes remove", all three (two creations
--   that stopped half way, with no member and no activity; one archived subspace with 2 members that lost its parts).
-- Why a repair: the reject rules take a part whose owner is gone, never an owner whose part is gone, so the copy keeps these.
-- What goes with the space: the same rows the classifier would take when the space is rejected. The edge map below is a
--   COPY of section 2 of 30-architect-classifier-reconstruction.sql (keep the two equal) and the same loop runs over it.
--   On top, as the copy step does: every credential that names the space (rule K4), and the activity records and in-app
--   notifications that name it.
-- R0 stops when a case needs a person: more than :max_spaces spaces (default 5), a top-level space (level 0), a space
--    that has subspaces, or an innovation hub that lists it. A subspace (level 1 or 2) that names NO parent is removed too:
--    it is one more missing part (production copy of 2026-12-01 has such a row), and it is counted.
-- Before the deletes it is checked that no row that STAYS points at a row that goes (so no foreign key rule can empty
--   or remove a row outside the set). After them it is checked per table that exactly the rows meant are gone
--   (join tables without an id are reported).
-- Users are never deleted: a user loses the roles in the removed subspace only. File storage is not touched (rows only).
-- No authorization reset is needed: the rows and their policies go together.
-- touches: space and what it owns (actor, profile, community, role_set, role, communication, room, space_about, license,
--          storage_aggregator, storage_bucket, file, authorization_policy, credential, activity, in_app_notification, ...)
-- usage: through 74-apply-repairs.sh (one transaction). Another limit: psql -v max_spaces=8
-- 2026-12-13: a TOP-LEVEL space (level 0) without collaboration is removed too, but only when a person has ruled it and
--   says how many: psql -v l0_ruled=<number> (through 74-apply-repairs.sh: REPAIR_ARGS="-v l0_ruled=1"). The number must
--   equal what the data holds, so a ruling for one never covers a second. Without it the file stops as before.
--   Ruled by product for the production backup of 2026-12-12: one top-level space and two subspaces, creations of
--   2026-12-10 that stopped half way, "can be deleted with the rest of the clean up". The account of the space stays.
\set ON_ERROR_STOP on
\pset footer off
\if :{?max_spaces} \else \set max_spaces 5 \endif
\if :{?l0_ruled} \else \set l0_ruled 0 \endif
SELECT set_config('rs.max', :'max_spaces', false) \g /dev/null
SELECT set_config('rs.l0', :'l0_ruled', false) \g /dev/null
SET client_min_messages = warning;
\echo === space without collaboration delete: the spaces
CREATE TEMP TABLE rs_seed AS SELECT s.id, s.level, s."parentSpaceId" AS parent FROM space s WHERE s."collaborationId" IS NULL;
SELECT 'L' || level AS level, count(*) AS spaces_without_collaboration,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM space x WHERE x."parentSpaceId"=rs_seed.id)) AS of_those_with_subspaces,
       count(*) FILTER (WHERE parent IS NULL) AS of_those_with_no_parent_named,
       (SELECT count(DISTINCT c."actorId") FROM credential c WHERE c."resourceID" IN (SELECT id::text FROM rs_seed r WHERE r.level=rs_seed.level) AND c.type='space-member') AS members_who_lose_the_role
  FROM rs_seed GROUP BY level ORDER BY 1;
\echo === R0: stop when a case needs a person (expected: no error)
DO $$ BEGIN
  IF (SELECT count(*) FROM rs_seed) > current_setting('rs.max')::int THEN RAISE EXCEPTION 'spaces without collaboration: %, above the limit %: a person looks', (SELECT count(*) FROM rs_seed), current_setting('rs.max'); END IF;
  IF (SELECT count(*) FROM rs_seed WHERE level=0) <> current_setting('rs.l0')::int THEN
    RAISE EXCEPTION 'top-level spaces without collaboration: %, ruled by a person: %. Not removed here: a person looks, then runs with -v l0_ruled=<that number>', (SELECT count(*) FROM rs_seed WHERE level=0), current_setting('rs.l0'); END IF;
  IF EXISTS (SELECT 1 FROM space x JOIN rs_seed r ON x."parentSpaceId"=r.id) THEN RAISE EXCEPTION 'a space without collaboration has subspaces: not removed here, a person looks'; END IF;
  IF to_regclass('public.innovation_hub') IS NOT NULL AND EXISTS (SELECT 1 FROM innovation_hub h, rs_seed r WHERE h."spaceListFilter" LIKE '%' || r.id::text || '%') THEN
    RAISE EXCEPTION 'an innovation hub lists a space without collaboration: a person looks'; END IF;
END $$;
\echo === the rows that go: the space, then the same loop as the classifier
CREATE TEMP TABLE rs_del (tbl text, id text, rnd int, PRIMARY KEY (tbl, id));
INSERT INTO rs_del SELECT 'space', id::text, 0 FROM rs_seed;
CREATE TEMP TABLE rs_edge (kind text, child text, col text, owner text);
INSERT INTO rs_edge VALUES
 -- actor CTI
 ('fk','actor','id','account'), ('fk','actor','id','virtual_contributor'), ('fk','actor','id','user'), ('fk','actor','id','organization'), ('fk','actor','id','space'),
 ('fk','user','id','actor'), ('fk','organization','id','actor'), ('fk','virtual_contributor','id','actor'), ('fk','space','id','actor'), ('fk','account','id','actor'),
 -- account
 ('ptr','license','licenseId','account'), ('ptr','storage_aggregator','storageAggregatorId','account'),
 ('fk','credential','actorId','actor'), ('fk','innovation_pack','accountId','account'), ('fk','innovation_hub','accountId','account'),
 -- virtual contributor
 ('ptr','ai_persona','aiPersonaID','virtual_contributor'), ('ptr','knowledge_base','knowledgeBaseId','virtual_contributor'),
 -- space / template content space
 ('ptr','collaboration','collaborationId','space'), ('ptr','community','communityId','space'), ('ptr','space_about','aboutId','space'),
 ('ptr','templates_manager','templatesManagerId','space'), ('ptr','license','licenseId','space'), ('ptr','storage_aggregator','storageAggregatorId','space'),
 ('ptr','collaboration','collaborationId','template_content_space'), ('ptr','space_about','aboutId','template_content_space'),
 ('fk','template_content_space','parentSpaceId','template_content_space'), ('fk','space','parentSpaceId','space'),
 -- collaboration
 ('fk','activity','collaborationID','collaboration'), ('ptr','callouts_set','calloutsSetId','collaboration'), ('ptr','innovation_flow','innovationFlowId','collaboration'),
 ('ptr','license','licenseId','collaboration'), ('ptr','timeline','timelineId','collaboration'),
 ('ptr','calendar','calendarId','timeline'), ('fk','calendar_event','calendarId','calendar'),
 ('fk','innovation_flow_state','innovationFlowId','innovation_flow'), ('ptr','profile','profileId','innovation_flow'), ('ptr','tagset_template','flowStatesTagsetTemplateId','innovation_flow'),
 -- callouts
 ('ptr','callouts_set','calloutsSetId','knowledge_base'), ('fk','callout','calloutsSetId','callouts_set'), ('ptr','tagset_template_set','tagsetTemplateSetId','callouts_set'),
 ('fk','tagset_template','tagsetTemplateSetId','tagset_template_set'),
 ('fk','callout_contribution','calloutId','callout'), ('ptr','callout_contribution_defaults','contributionDefaultsId','callout'), ('ptr','callout_framing','framingId','callout'),
 ('ptr','classification','classificationId','callout'), ('ptr','room','commentsId','callout'),
 ('ptr','classification','classificationId','callout_contribution'), ('ptr','link','linkId','callout_contribution'), ('ptr','post','postId','callout_contribution'),
 ('ptr','whiteboard','whiteboardId','callout_contribution'), ('ptr','memo','memoId','callout_contribution'), ('ptr','collabora_document','collaboraDocumentId','callout_contribution'),
 ('ptr','whiteboard','whiteboardId','callout_framing'), ('ptr','memo','memoId','callout_framing'), ('ptr','link','linkId','callout_framing'), ('ptr','media_gallery','mediaGalleryId','callout_framing'),
 ('ptr','poll','pollId','callout_framing'), ('ptr','profile','profileId','callout_framing'), ('ptr','collabora_document','collaboraDocumentId','callout_framing'),
 ('fk','callout_form','framingId','callout_framing'), ('fk','callout_form_response','formId','callout_form'), ('fk','poll_option','pollId','poll'), ('fk','poll_vote','pollId','poll'),
 ('ptr','room','commentsId','post'), ('ptr','profile','profileId','post'), ('ptr','profile','profileId','whiteboard'), ('ptr','profile','profileId','memo'), ('ptr','profile','profileId','link'),
 ('ptr','profile','profileId','collabora_document'), ('ptr','file','documentId','collabora_document'), ('fk','signing_attempt','memoId','memo'),
 ('ptr','room','commentsId','calendar_event'), ('ptr','profile','profileId','calendar_event'),
 -- community
 ('ptr','communication','communicationId','community'), ('ptr','role_set','roleSetId','community'), ('fk','user_group','communityId','community'),
 ('ptr','room','updatesId','communication'),
 ('fk','role','roleSetId','role_set'), ('ptr','form','applicationFormId','role_set'), ('ptr','license','licenseId','role_set'),
 ('fk','application','roleSetId','role_set'), ('fk','invitation','roleSetId','role_set'), ('fk','platform_invitation','roleSetId','role_set'),
 -- application_questions and conversation_membership have no id column (join tables): handled by the FK cascade, not modelled here
 ('ptr','lifecycle','lifecycleId','application'), ('ptr','lifecycle','lifecycleId','invitation'),
 ('ptr','community_guidelines','guidelinesId','space_about'), ('ptr','profile','profileId','space_about'), ('fk','classification_entry','spaceAboutId','space_about'),
 ('ptr','profile','profileId','community_guidelines'),
 -- messaging
 ('ptr','room','roomId','conversation'), ('ptr','storage_aggregator','storageAggregatorId','conversation'),
 ('fk','in_app_notification','roomID','room'), ('fk','in_app_notification','calloutID','callout'), ('fk','in_app_notification','contributionID','callout_contribution'),
 ('fk','in_app_notification','calendarEventID','calendar_event'), ('fk','in_app_notification','invitationID','invitation'), ('fk','in_app_notification','applicationID','application'),
 -- profile chain
 ('ptr','profile','profileId','actor'), ('ptr','profile','profileId','discussion'), ('ptr','profile','profileId','innovation_hub'), ('ptr','profile','profileId','innovation_pack'),
 ('ptr','profile','profileId','knowledge_base'), ('ptr','profile','profileId','template'), ('ptr','profile','profileId','user_group'),
 ('ptr','location','locationId','profile'), ('ptr','storage_bucket','storageBucketId','profile'),
 ('fk','tagset','profileId','profile'), ('fk','visual','profileId','profile'), ('fk','reference','profileId','profile'),
 ('fk','tagset','classificationId','classification'), ('ptr','tagset','tagsetId','file'),
 -- storage
 ('fk','storage_bucket','storageAggregatorId','storage_aggregator'), ('ptr','storage_bucket','directStorageId','storage_aggregator'),
 ('fk','file','storageBucketId','storage_bucket'), ('fk','file_backup_outbox','fileId','file'),
 ('fk','visual','mediaGalleryId','media_gallery'), ('ptr','storage_bucket','storageBucketId','media_gallery'),
 -- templates
 ('ptr','templates_set','templatesSetId','templates_manager'), ('fk','template_default','templatesManagerId','templates_manager'),
 ('fk','template','templatesSetId','templates_set'), ('fk','innovation_pack','templatesSetId','templates_set'),
 ('ptr','template_content_space','contentSpaceId','template'), ('ptr','callout','calloutId','template'), ('ptr','whiteboard','whiteboardId','template'), ('ptr','community_guidelines','communityGuidelinesId','template'),
 -- licensing
 ('fk','license_entitlement','licenseId','license'),
 -- organization
 ('ptr','role_set','roleSetId','organization'), ('ptr','storage_aggregator','storageAggregatorId','organization'), ('ptr','organization_verification','verificationId','organization'),
 ('ptr','lifecycle','lifecycleId','organization_verification'), ('fk','user_group','organizationId','organization'),
 -- user
 ('ptr','user_settings','settingsId','user'), ('ptr','storage_aggregator','storageAggregatorId','user'), ('fk','mcp_api_key','userId','user'),
 ('fk','device_push_token','userId','user'), ('fk','push_subscription','userId','user'), ('fk','application','userId','user');
INSERT INTO rs_edge SELECT 'ptr','authorization_policy','authorizationId',table_name FROM information_schema.columns
 WHERE table_schema='public' AND column_name='authorizationId' AND table_name NOT LIKE '\_%';
DELETE FROM rs_edge e WHERE to_regclass('public.'||quote_ident(e.child)) IS NULL OR to_regclass('public.'||quote_ident(e.owner)) IS NULL
   OR NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public' AND c.table_name=CASE WHEN e.kind='fk' THEN e.child ELSE e.owner END AND c.column_name=e.col);
DO $$
DECLARE e record; n bigint; total bigint; rnd int := 0;
BEGIN
  LOOP
    rnd := rnd + 1; total := 0;
    FOR e IN SELECT * FROM rs_edge LOOP
      IF e.kind = 'fk' THEN
        EXECUTE format($q$INSERT INTO rs_del SELECT %L, c.id::text, %s FROM %I c
                          WHERE c.%I IS NOT NULL AND EXISTS (SELECT 1 FROM rs_del o WHERE o.tbl=%L AND o.id=c.%I::text)
                          ON CONFLICT DO NOTHING$q$, e.child, rnd, e.child, e.col, e.owner, e.col);
      ELSE
        EXECUTE format($q$INSERT INTO rs_del SELECT %L, c.id::text, %s FROM %I c
                          WHERE EXISTS (SELECT 1 FROM %I p JOIN rs_del o ON o.tbl=%L AND o.id=p.id::text WHERE p.%I=c.id)
                            AND NOT EXISTS (SELECT 1 FROM %I p2 WHERE p2.%I=c.id AND NOT EXISTS (SELECT 1 FROM rs_del o2 WHERE o2.tbl=%L AND o2.id=p2.id::text))
                          ON CONFLICT DO NOTHING$q$, e.child, rnd, e.child, e.owner, e.owner, e.col, e.owner, e.col, e.owner);
      END IF;
      GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    END LOOP;
    EXIT WHEN total = 0 OR rnd > 20;
  END LOOP;
END $$;
-- as the copy step does (K4), and the two tables that name a space without a modelled edge
INSERT INTO rs_del SELECT 'credential', c.id::text, 90 FROM credential c WHERE c."resourceID" IN (SELECT id::text FROM rs_seed) ON CONFLICT DO NOTHING;
INSERT INTO rs_del SELECT 'activity', a.id::text, 91 FROM activity a WHERE a."resourceID"::text IN (SELECT id::text FROM rs_seed) OR a."parentID"::text IN (SELECT id::text FROM rs_seed) ON CONFLICT DO NOTHING;
INSERT INTO rs_del SELECT 'in_app_notification', n.id::text, 92 FROM in_app_notification n WHERE n."spaceID" IN (SELECT id FROM rs_seed) ON CONFLICT DO NOTHING;
INSERT INTO rs_del SELECT 'in_app_notification', n.id::text, 93 FROM in_app_notification n
 WHERE (n."invitationID"::text IN (SELECT id FROM rs_del WHERE tbl='invitation') OR n."applicationID"::text IN (SELECT id FROM rs_del WHERE tbl='application')
     OR n."roomID"::text IN (SELECT id FROM rs_del WHERE tbl='room')) ON CONFLICT DO NOTHING;
\echo === before: what goes, per table
SELECT tbl, count(*) AS rows_to_delete FROM rs_del GROUP BY 1 ORDER BY 1;
\echo === R0b: nothing that goes may be a user, an organization, an account, a virtual contributor, another space or a content row (expected: no error)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM rs_del WHERE tbl IN ('user','organization','account','virtual_contributor','collaboration','callout','callouts_set','template','innovation_pack','templates_set','conversation')) THEN
    RAISE EXCEPTION 'the rows to delete reach a table that a broken subspace must not own: %', (SELECT string_agg(DISTINCT tbl, ', ') FROM rs_del WHERE tbl IN ('user','organization','account','virtual_contributor','collaboration','callout','callouts_set','template','innovation_pack','templates_set','conversation'));
  END IF;
  IF (SELECT count(*) FROM rs_del WHERE tbl='space') <> (SELECT count(*) FROM rs_seed) THEN RAISE EXCEPTION 'the rows to delete reach another space'; END IF;
  IF (SELECT count(*) FROM rs_del WHERE tbl='actor') <> (SELECT count(*) FROM rs_seed) THEN RAISE EXCEPTION 'the rows to delete reach an actor that is not one of the spaces'; END IF;
  IF EXISTS (SELECT 1 FROM credential c WHERE c."actorId"::text IN (SELECT id FROM rs_del WHERE tbl='actor') AND c.id::text NOT IN (SELECT id FROM rs_del WHERE tbl='credential')) THEN RAISE EXCEPTION 'a credential held by a removed space is not in the set'; END IF;
END $$;
\echo === R0c: rows that STAY and point at a row that goes, per foreign key (expected: none, or only join tables without an id that go along)
CREATE TEMP TABLE rs_point (child text, col text, parent text, rule text, child_has_id boolean, rows_that_stay bigint);
DO $$ DECLARE k record; n bigint; hasid boolean; BEGIN
  FOR k IN SELECT c.conrelid::regclass::text AS child, a.attname AS col, c.confrelid::regclass::text AS parent, c.confdeltype::text AS rule
             FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
            WHERE c.contype='f' AND array_length(c.conkey,1)=1 AND c.connamespace='public'::regnamespace
              AND trim(both '"' from c.confrelid::regclass::text) IN (SELECT tbl FROM rs_del) LOOP
    hasid := EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid=k.child::regclass AND x.attname='id' AND NOT x.attisdropped);
    IF hasid THEN
      EXECUTE format('SELECT count(*) FROM %s c WHERE c.%I::text IN (SELECT id FROM rs_del WHERE tbl=%L) AND NOT EXISTS (SELECT 1 FROM rs_del d WHERE d.tbl=%L AND d.id=c.id::text)',
                     k.child, k.col, trim(both '"' from k.parent), trim(both '"' from k.child)) INTO n;
    ELSE
      EXECUTE format('SELECT count(*) FROM %s c WHERE c.%I::text IN (SELECT id FROM rs_del WHERE tbl=%L)', k.child, k.col, trim(both '"' from k.parent)) INTO n;
    END IF;
    IF n > 0 THEN INSERT INTO rs_point VALUES (k.child, k.col, k.parent, CASE k.rule WHEN 'c' THEN 'cascade' WHEN 'n' THEN 'set null' ELSE 'refuse' END, hasid, n); END IF;
  END LOOP;
END $$;
SELECT child, col, parent, rule, rows_that_stay FROM rs_point ORDER BY 1,2;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM rs_point WHERE child_has_id) THEN
    RAISE EXCEPTION 'a row that stays points at a row that goes (%): a person looks before any row is written', (SELECT string_agg(child||'.'||col, ', ') FROM rs_point WHERE child_has_id);
  END IF;
END $$;
CREATE TEMP TABLE rs_count (tbl text PRIMARY KEY, before bigint, after bigint, has_id boolean);
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT t.table_name, EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public' AND c.table_name=t.table_name AND c.column_name='id') AS has_id
             FROM information_schema.tables t WHERE t.table_schema='public' AND t.table_type='BASE TABLE' LOOP
    EXECUTE format('INSERT INTO rs_count SELECT %L, count(*), NULL, %L FROM %I', r.table_name, r.has_id, r.table_name);
  END LOOP;
END $$;
CREATE TEMP TABLE rs_upd AS SELECT relname, n_tup_upd AS upd FROM pg_stat_xact_user_tables WHERE schemaname='public';
\echo === R1: the deletes (table after table, repeated until every row meant is gone)
DO $$
DECLARE t record; n bigint; left_rows bigint; pass int := 0; progress bigint;
BEGIN
  LOOP
    pass := pass + 1; progress := 0;
    FOR t IN SELECT DISTINCT tbl FROM rs_del LOOP
      BEGIN
        EXECUTE format('DELETE FROM %I x USING rs_del d WHERE d.tbl=%L AND x.id::text=d.id', t.tbl, t.tbl);
        GET DIAGNOSTICS n = ROW_COUNT; progress := progress + n;
      EXCEPTION WHEN foreign_key_violation THEN NULL;   -- something still points at it: a later pass takes it
      END;
    END LOOP;
    left_rows := 0;
    FOR t IN SELECT DISTINCT tbl FROM rs_del LOOP
      EXECUTE format('SELECT count(*) FROM %I x JOIN rs_del d ON d.tbl=%L AND x.id::text=d.id', t.tbl, t.tbl) INTO n; left_rows := left_rows + n;
    END LOOP;
    EXIT WHEN left_rows = 0;
    IF progress = 0 OR pass > 30 THEN RAISE EXCEPTION 'the deletes cannot finish: % rows are still pointed at by rows that stay', left_rows; END IF;
  END LOOP;
END $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT tbl FROM rs_count LOOP EXECUTE format('UPDATE rs_count SET after=(SELECT count(*) FROM %I) WHERE tbl=%L', r.tbl, r.tbl); END LOOP;
END $$;
\echo === check 1: the rule on the repaired state. Expected: 0 spaces without collaboration, 0 credentials that name a removed space
SELECT (SELECT count(*) FROM space WHERE "collaborationId" IS NULL) AS spaces_without_collaboration,
       (SELECT count(*) FROM credential c WHERE c."resourceID" IN (SELECT id::text FROM rs_seed)) AS credentials_naming_a_removed_space,
       (SELECT count(*) FROM activity a WHERE a."resourceID"::text IN (SELECT id::text FROM rs_seed) OR a."parentID"::text IN (SELECT id::text FROM rs_seed)) AS activity_naming_a_removed_space;
\echo === check 2: per table, rows gone against rows meant. Expected: every line "as meant"; a join table without an id may read "went along"
SELECT c.tbl, c.before - c.after AS gone, coalesce(d.n,0) AS meant,
       CASE WHEN c.before - c.after = coalesce(d.n,0) THEN 'as meant' WHEN NOT c.has_id AND c.before > c.after THEN 'went along (join table, no id)' ELSE 'NOT AS MEANT' END AS verdict
  FROM rs_count c LEFT JOIN (SELECT tbl, count(*) AS n FROM rs_del GROUP BY 1) d ON d.tbl=c.tbl
 WHERE c.before <> c.after OR d.n IS NOT NULL ORDER BY 1;
\echo === check 3: totals. Expected: tables_not_as_meant 0; users and organizations gone 0; spaces gone = spaces meant (rows_set_empty_inside_the_set is information: links between rows that both go)
SELECT (SELECT count(*) FROM rs_count c LEFT JOIN (SELECT tbl, count(*) AS n FROM rs_del GROUP BY 1) d ON d.tbl=c.tbl WHERE c.before - c.after <> coalesce(d.n,0) AND c.has_id) AS tables_not_as_meant,
       (SELECT coalesce(sum(s.n_tup_upd - coalesce(u.upd,0)),0) FROM pg_stat_xact_user_tables s LEFT JOIN rs_upd u ON u.relname=s.relname WHERE s.schemaname='public') AS rows_set_empty_inside_the_set,
       (SELECT before - after FROM rs_count WHERE tbl='user') AS users_gone, (SELECT before - after FROM rs_count WHERE tbl='organization') AS organizations_gone,
       (SELECT before - after FROM rs_count WHERE tbl='space') AS spaces_gone, (SELECT count(*) FROM rs_seed) AS spaces_meant;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM rs_count c LEFT JOIN (SELECT tbl, count(*) AS n FROM rs_del GROUP BY 1) d ON d.tbl=c.tbl WHERE c.before - c.after <> coalesce(d.n,0) AND c.has_id)
     OR (SELECT before - after FROM rs_count WHERE tbl='user') <> 0 OR (SELECT before - after FROM rs_count WHERE tbl='organization') <> 0
     OR (SELECT before - after FROM rs_count WHERE tbl='space') <> (SELECT count(*) FROM rs_seed)
     OR EXISTS (SELECT 1 FROM space WHERE "collaborationId" IS NULL) THEN
    RAISE EXCEPTION 'space without collaboration delete: the rows written are not the rows meant';
  END IF;
END $$;
\echo === space without collaboration delete done
