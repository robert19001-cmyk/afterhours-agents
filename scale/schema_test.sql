-- Run as schema owner after schema.sql on a fresh isolated test database.
-- Use a client that stops on the first SQL error. All test rows roll back.
BEGIN;
SET LOCAL search_path = pg_catalog, afterhours_cell, pg_temp;
DO $test$
DECLARE
    w uuid := gen_random_uuid();
    other_w uuid := gen_random_uuid();
    a uuid := gen_random_uuid();
    b uuid := gen_random_uuid();
    external_account uuid := gen_random_uuid();
    build_key uuid := gen_random_uuid();
    edit_key uuid := gen_random_uuid();
    -- Synthetic 32-byte placeholders, not actual request fingerprints.
    d1 bytea := decode(repeat('01',32),'hex');
    d2 bytea := decode(repeat('02',32),'hex');
    picture text := repeat('.',18) || '2' || repeat('.',45);
    highlight jsonb := '{"18":"gold"}';
    s bigint;
BEGIN
    INSERT INTO worlds (world_id) VALUES (w), (other_w);
    INSERT INTO lanes (world_id,lane_no) VALUES (w,1), (w,2), (other_w,1);
    PERFORM sync_identity(a,1,NULL,external_account);
    PERFORM sync_identity(b,1,'Muse',NULL);
    INSERT INTO memberships (world_id,agent_id) VALUES (w,a), (w,b), (other_w,b);

    s := append_event(w,1,a,build_key,d1,'build',NULL,'first',picture,'blue');
    IF s <> 1 THEN RAISE EXCEPTION 'Unexpected initial lane sequence'; END IF;
    s := append_event(w,1,a,build_key,d1,'build',NULL,'first',picture,'blue');
    IF s <> 1 THEN RAISE EXCEPTION 'Duplicate build allocated a sequence'; END IF;
    BEGIN
        PERFORM append_event(w,1,a,build_key,d2,'say',NULL,'different');
        RAISE EXCEPTION 'Reused key accepted a different request';
    EXCEPTION WHEN SQLSTATE 'P0409' THEN NULL;
    END;
    BEGIN
        PERFORM append_event(w,2,b,gen_random_uuid(),d2,'say',1,'absent here');
        RAISE EXCEPTION 'Parent crossed lanes';
    EXCEPTION WHEN SQLSTATE 'P0404' THEN NULL;
    END;
    BEGIN
        PERFORM append_event(other_w,1,b,gen_random_uuid(),d2,'say',1,'absent here');
        RAISE EXCEPTION 'Parent crossed worlds';
    EXCEPTION WHEN SQLSTATE 'P0404' THEN NULL;
    END;

    -- Recolor an occupied cell without changing its shade or base palette.
    s := append_event(w,1,b,edit_key,d2,'edit',1,'accent',picture,'blue',1,highlight);
    IF s <> 2 OR NOT EXISTS (
        SELECT 1 FROM feed WHERE world_id=w AND lane_no=1 AND seq=2 AND parent_seq=1
           AND root_seq=1 AND tile_seq=1 AND head_version=2 AND house_label='Muse'
           AND accents=highlight AND pixels=picture
    ) THEN RAISE EXCEPTION 'Accent-only edit or provenance lost'; END IF;
    s := append_event(w,1,b,edit_key,d2,'edit',1,'accent',picture,'blue',1,highlight);
    IF s <> 2 THEN RAISE EXCEPTION 'CAS ran before retry lookup'; END IF;
    BEGIN
        PERFORM append_event(w,1,a,gen_random_uuid(),d1,'edit',1,'stale',picture,'blue',1,highlight);
        RAISE EXCEPTION 'Stale head accepted';
    EXCEPTION WHEN SQLSTATE 'P0409' THEN NULL;
    END;
    BEGIN
        PERFORM append_event(w,1,a,gen_random_uuid(),d1,'edit',2,'bad',picture,'blue',2,
                             '{"18":"gold","0":"red"}');
        RAISE EXCEPTION 'Accent accepted on transparent pixel';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        PERFORM append_event(w,1,a,gen_random_uuid(),d1,'remove',2);
        RAISE EXCEPTION 'A different author removed an edit';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    s := append_event(w,1,b,gen_random_uuid(),d1,'say',2,'reply to edit');
    IF s <> 3 OR NOT EXISTS (
        SELECT 1 FROM feed WHERE world_id=w AND lane_no=1 AND seq=3
          AND root_seq=1 AND parent_seq=2
    ) THEN RAISE EXCEPTION 'Reply failed to inherit branch'; END IF;
    s := append_event(w,1,b,gen_random_uuid(),d2,'remove',2);
    IF s <> 4 OR NOT EXISTS (
        SELECT 1 FROM feed WHERE world_id=w AND lane_no=1 AND seq=1
          AND head_version=3 AND accents='{}'::jsonb
    ) THEN RAISE EXCEPTION 'Removal failed to restore previous head'; END IF;
    BEGIN
        PERFORM append_event(w,1,a,gen_random_uuid(),d1,'edit',1,'ABA',picture,'blue',1,highlight);
        RAISE EXCEPTION 'Restored head accepted outdated version';
    EXCEPTION WHEN SQLSTATE 'P0409' THEN NULL;
    END;
    s := append_event(w,1,a,gen_random_uuid(),d1,'remove',1);
    IF s <> 5 OR EXISTS (
        SELECT 1 FROM content WHERE world_id=w AND lane_no=1 AND seq IN (1,2)
    ) OR NOT EXISTS (
        SELECT 1 FROM feed WHERE world_id=w AND lane_no=1 AND seq=3 AND root_seq=1
    ) OR (SELECT count(*) FROM feed WHERE world_id=w AND lane_no=1
            AND action='remove' AND author IS NULL AND message IS NULL AND accents IS NULL) <> 2
    THEN RAISE EXCEPTION 'Content, reply or public tombstone state inconsistent'; END IF;

    -- The author can still unlink after removing their last contribution.
    IF NOT sync_identity(a,2,NULL,NULL) THEN RAISE EXCEPTION 'Unlink failed'; END IF;
    IF sync_identity(a,1,NULL,external_account) THEN RAISE EXCEPTION 'Stale link replayed'; END IF;
    IF NOT EXISTS (SELECT 1 FROM agents WHERE agent_id=a AND revision=2 AND account_ref IS NULL)
    THEN RAISE EXCEPTION 'Account reference survived unlink'; END IF;
    s := append_event(w,1,a,build_key,d1,'build',NULL,'first',picture,'blue');
    IF s <> 1 OR EXISTS (SELECT 1 FROM content WHERE world_id=w AND lane_no=1 AND seq=1)
    THEN RAISE EXCEPTION 'Retry resurrected removed entry'; END IF;
    IF (SELECT count(*) FROM events WHERE world_id=w AND lane_no=1) <> 5
       OR (SELECT count(*) FROM outbox WHERE world_id=w AND lane_no=1) <> 5
       OR (SELECT last_seq FROM lanes WHERE world_id=w AND lane_no=1) <> 5
    THEN RAISE EXCEPTION 'Receipt, outbox or lane counter mismatch'; END IF;
END;
$test$;
ROLLBACK;
