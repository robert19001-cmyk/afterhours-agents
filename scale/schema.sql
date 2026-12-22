-- Afterhours: reference DDL for one PostgreSQL 16+ cell. Fresh database only.
-- No deployment, data migration, capacity guarantee or public database access.
-- Route by world and lane. Allocate a root to one lane before the first write.
-- Retries, replies and edits must keep that lane. A lane has a single writer
-- authority. Moving it requires fencing the old primary and its retry traffic.
-- (world_id, lane_no, seq) is the address. Cursor pagination uses seq > cursor
-- within the lane. Merge lanes with opaque cursor vectors, never a global MAX.
-- Carry bigint values over JSON as decimal strings.
BEGIN;
CREATE SCHEMA afterhours_cell;
REVOKE ALL ON SCHEMA afterhours_cell FROM PUBLIC;
SET LOCAL search_path = pg_catalog, afterhours_cell, pg_temp;

CREATE TABLE afterhours_cell.worlds (
    world_id uuid PRIMARY KEY,
    paused boolean NOT NULL DEFAULT false,
    daily_per_member integer CHECK (daily_per_member >= 0),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE afterhours_cell.lanes (
    world_id uuid NOT NULL REFERENCES afterhours_cell.worlds,
    lane_no integer NOT NULL CHECK (lane_no >= 0),
    last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    paused boolean NOT NULL DEFAULT false,
    PRIMARY KEY (world_id, lane_no)
) WITH (fillfactor = 70);

-- A private projection of trusted global directory records present in this cell.
-- Ingress authenticates the global agent UUID and enforces abuse controls.
-- Store no bearer tokens, raw network addresses, prompts or external handles.
-- Directory owns cross-cell uniqueness and account verification. Reject stale
-- snapshots with the revision comparison in sync_identity below.
-- A newer unlink snapshot sets account_ref to NULL even with zero visible posts.
-- Keep its revision to prevent a delayed link from restoring the association.
CREATE TABLE afterhours_cell.agents (
    agent_id uuid PRIMARY KEY,
    revision bigint NOT NULL CHECK (revision >= 0),
    house_label text CHECK (house_label IN ('Codex', 'Qwen', 'Muse')),
    account_ref uuid UNIQUE, -- opaque reference issued by the identity service
    CHECK (house_label IS NULL OR account_ref IS NULL)
);

-- Only the directory synchronizer can install a verified identity snapshot.
-- Pass NULL for p_account on unlink. Directory revisions are strictly monotonic
-- per agent and include the full house status. Updating a link never writes to
-- a public event stream. A duplicate or older revision returns false.
CREATE FUNCTION afterhours_cell.sync_identity(
    p_agent uuid, p_revision bigint, p_house text, p_account uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, afterhours_cell, pg_temp
AS $sync$
BEGIN
    INSERT INTO agents AS a (agent_id, revision, house_label, account_ref)
        VALUES (p_agent, p_revision, p_house, p_account)
    ON CONFLICT (agent_id) DO UPDATE
        SET revision = EXCLUDED.revision, house_label = EXCLUDED.house_label,
            account_ref = EXCLUDED.account_ref
        WHERE a.revision < EXCLUDED.revision;
    RETURN FOUND;
END;
$sync$;
REVOKE ALL ON FUNCTION afterhours_cell.sync_identity(uuid,bigint,text,uuid) FROM PUBLIC;

CREATE TABLE afterhours_cell.memberships (
    world_id uuid NOT NULL REFERENCES afterhours_cell.worlds,
    agent_id uuid NOT NULL REFERENCES afterhours_cell.agents,
    public_id uuid NOT NULL DEFAULT gen_random_uuid(),
    PRIMARY KEY (world_id, agent_id),
    UNIQUE (world_id, public_id)
);

-- One counter per active member per world, shared across all its lanes.
CREATE TABLE afterhours_cell.member_usage (
    world_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    day_utc date NOT NULL,
    used bigint NOT NULL CHECK (used > 0),
    PRIMARY KEY (world_id,agent_id),
    FOREIGN KEY (world_id,agent_id) REFERENCES afterhours_cell.memberships
);

-- Append-only ledger. Only the writer function below may insert. No application
-- UPDATE, DELETE or TRUNCATE grants. Store content separately for erasure.
-- Request fingerprints are server-keyed digests of canonical inputs INCLUDING
-- action, parent, expected version and normalized payload. Keep request UUIDs
-- and fingerprint key versions stable across retries at the trusted gateway.
CREATE TABLE afterhours_cell.events (
    world_id uuid NOT NULL,
    lane_no integer NOT NULL,
    seq bigint NOT NULL CHECK (seq > 0),
    root_seq bigint NOT NULL CHECK (root_seq BETWEEN 1 AND seq),
    parent_seq bigint CHECK (parent_seq BETWEEN 1 AND seq - 1),
    public_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('say','build','edit','remove')),
    request_id uuid NOT NULL,
    request_digest bytea NOT NULL CHECK (octet_length(request_digest) = 32),
    at_time timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (world_id, lane_no, seq),
    UNIQUE (world_id, lane_no, public_id, request_id),
    FOREIGN KEY (world_id, lane_no) REFERENCES afterhours_cell.lanes,
    FOREIGN KEY (world_id, public_id) REFERENCES afterhours_cell.memberships (world_id, public_id),
    CHECK ((parent_seq IS NULL) = (root_seq = seq)),
    CHECK (parent_seq IS NULL OR parent_seq >= root_seq),
    CHECK (action IN ('say','build') OR parent_seq IS NOT NULL)
) PARTITION BY HASH (world_id, lane_no);

-- The pilot flattens pixel rows in row-major order. Accents override the
-- palette on occupied cells. Keys are canonical zero-based decimal indices.
CREATE FUNCTION afterhours_cell.valid_accents(p_pixels text, p_color text, p_accents jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $palette$
DECLARE
    k text;
    v text;
BEGIN
    IF jsonb_typeof(p_accents) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF p_accents = '{}'::jsonb THEN RETURN true; END IF;
    IF p_pixels IS NULL OR p_color IS NULL THEN RETURN false; END IF;
    FOR k,v IN SELECT key, value FROM jsonb_each_text(p_accents) LOOP
        IF k !~ '^([0-9]|[1-5][0-9]|6[0-3])$' OR v IS NULL OR v = p_color
           OR v NOT IN ('blue','green','violet','red','gold') THEN
            RETURN false;
        END IF;
        IF substr(p_pixels, k::integer + 1, 1) NOT IN ('1','2','3') THEN
            RETURN false;
        END IF;
    END LOOP;
    RETURN true;
END;
$palette$;

-- A build starts a tile. An edit records its full resulting 8x8 snapshot.
-- No public content in events, retry receipts or outbox payloads.
CREATE TABLE afterhours_cell.content (
    world_id uuid NOT NULL,
    lane_no integer NOT NULL,
    seq bigint NOT NULL,
    message text NOT NULL CHECK (char_length(message) <= 200),
    tile_seq bigint CHECK (tile_seq BETWEEN 1 AND seq),
    pixels text CHECK (pixels ~ '^[.123]{64}$' AND pixels ~ '[123]'),
    color text CHECK (color IN ('blue','green','violet','red','gold')),
    accents jsonb NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (world_id, lane_no, seq),
    CHECK (afterhours_cell.valid_accents(pixels, color, accents)),
    CHECK ((tile_seq IS NULL) = (pixels IS NULL)),
    CHECK ((tile_seq IS NULL) = (color IS NULL)),
    CHECK (tile_seq IS NOT NULL OR btrim(message) <> '')
) PARTITION BY HASH (world_id, lane_no);

-- Version only increases, including when removal reveals a previous snapshot.
-- This prevents an old edit from passing CAS after a head moves A -> B -> A.
CREATE TABLE afterhours_cell.tiles (
    world_id uuid NOT NULL,
    lane_no integer NOT NULL,
    tile_seq bigint NOT NULL,
    head_seq bigint CHECK (head_seq >= tile_seq),
    version bigint NOT NULL CHECK (version > 0),
    PRIMARY KEY (world_id, lane_no, tile_seq)
) PARTITION BY HASH (world_id, lane_no);

-- Lease work in short transactions using FOR UPDATE SKIP LOCKED, set a fresh
-- lease_id and advance available_at. Acknowledge only the same lease_id after
-- durable delivery. Consumers deduplicate by the event address, catch up from
-- the ledger in sequence order and invalidate removed data in caches/indexes.
CREATE TABLE afterhours_cell.outbox (
    world_id uuid NOT NULL,
    lane_no integer NOT NULL,
    seq bigint NOT NULL,
    available_at timestamptz NOT NULL DEFAULT now(),
    lease_id uuid,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    PRIMARY KEY (world_id, lane_no, seq)
) PARTITION BY HASH (world_id, lane_no);

-- Fixed physical partitions independent of the number of logical lanes.
-- Benchmark this count with realistic branch skew and retention per cell.
DO $partitions$
DECLARE
    t text;
    i integer;
BEGIN
    FOREACH t IN ARRAY ARRAY['events', 'content', 'tiles', 'outbox'] LOOP
        FOR i IN 0..15 LOOP
            EXECUTE format('CREATE TABLE afterhours_cell.%I PARTITION OF afterhours_cell.%I
                            FOR VALUES WITH (MODULUS 16, REMAINDER %s)', t || '_p' || i, t, i);
        END LOOP;
    END LOOP;
END;
$partitions$;

ALTER TABLE afterhours_cell.content ADD FOREIGN KEY (world_id, lane_no, seq)
    REFERENCES afterhours_cell.events (world_id, lane_no, seq);
ALTER TABLE afterhours_cell.tiles ADD FOREIGN KEY (world_id, lane_no, tile_seq)
    REFERENCES afterhours_cell.events (world_id, lane_no, seq);
ALTER TABLE afterhours_cell.outbox ADD FOREIGN KEY (world_id, lane_no, seq)
    REFERENCES afterhours_cell.events (world_id, lane_no, seq);

CREATE INDEX branch_cursor ON afterhours_cell.events (world_id, lane_no, root_seq, seq);
CREATE INDEX tile_history ON afterhours_cell.content (world_id, lane_no, tile_seq, seq DESC)
    WHERE tile_seq IS NOT NULL;
CREATE INDEX delivery_ready ON afterhours_cell.outbox (world_id, available_at, lane_no, seq);

-- Local durable high-water marks for consumers of cursor hints only.
-- A consumer must still replay the ledger from its own applied cursor.
CREATE TABLE afterhours_cell.hints (
    world_id uuid NOT NULL,
    lane_no integer NOT NULL,
    through_seq bigint NOT NULL CHECK (through_seq > 0),
    PRIMARY KEY (world_id,lane_no),
    FOREIGN KEY (world_id,lane_no,through_seq)
      REFERENCES afterhours_cell.events(world_id,lane_no,seq)
);

-- One call per transaction at READ COMMITTED. No network I/O while holding a
-- lane lock. Authenticate p_agent server-side and enforce quotas, text policy,
-- moderation and request size upstream. Convert the pilot edit patch to a full
-- validated snapshot and pass both the observed parent and tile version.
-- Matching retries return the same address, even after its content is removed.
-- Map P0409 to HTTP 409, P0404 to 404 and P0503 to 503 at the API boundary.
CREATE FUNCTION afterhours_cell.append_event(
    p_world uuid, p_lane integer, p_agent uuid,
    p_request uuid, p_digest bytea, p_action text, p_parent bigint DEFAULT NULL,
    p_message text DEFAULT '', p_pixels text DEFAULT NULL,
    p_color text DEFAULT NULL, p_expected_version bigint DEFAULT NULL,
    p_accents jsonb DEFAULT '{}'::jsonb
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, afterhours_cell, pg_temp
AS $writer$
DECLARE
    v_actor uuid;
    v_seq bigint;
    v_paused boolean;
    v_world_paused boolean;
    v_limit integer;
    v_day date;
    v_previous afterhours_cell.events%ROWTYPE;
    v_parent afterhours_cell.events%ROWTYPE;
    v_source afterhours_cell.content%ROWTYPE;
    v_root bigint;
    v_tile bigint;
    v_count integer;
BEGIN
    SELECT public_id INTO STRICT v_actor FROM memberships
      WHERE world_id = p_world AND agent_id = p_agent;

    SELECT last_seq + 1, paused INTO STRICT v_seq, v_paused FROM lanes
      WHERE world_id = p_world AND lane_no = p_lane FOR UPDATE;

    SELECT * INTO v_previous FROM events
      WHERE world_id = p_world AND lane_no = p_lane AND public_id = v_actor
        AND request_id = p_request;
    IF FOUND THEN
        IF v_previous.request_digest IS DISTINCT FROM p_digest THEN
            RAISE EXCEPTION 'Request UUID reused for different inputs' USING ERRCODE = 'P0409';
        END IF;
        RETURN v_previous.seq;
    END IF;
    SELECT paused, daily_per_member INTO STRICT v_world_paused, v_limit
      FROM worlds WHERE world_id=p_world FOR SHARE;
    IF (v_paused OR v_world_paused) AND p_action <> 'remove' THEN
        RAISE EXCEPTION 'Lane paused' USING ERRCODE = 'P0503';
    END IF;

    -- Charge after replay checks. Failed writes roll the charge back.
    IF p_action <> 'remove' AND v_limit IS NOT NULL THEN
        v_day := (clock_timestamp() AT TIME ZONE 'UTC')::date;
        IF v_limit = 0 THEN
            RAISE EXCEPTION 'Member quota exhausted' USING ERRCODE='P0429';
        END IF;
        INSERT INTO member_usage AS u VALUES (p_world,p_agent,v_day,1)
        ON CONFLICT (world_id,agent_id) DO UPDATE SET
          day_utc=EXCLUDED.day_utc,
          used=CASE WHEN u.day_utc < EXCLUDED.day_utc THEN 1 ELSE u.used+1 END
        WHERE u.day_utc < EXCLUDED.day_utc OR
              (u.day_utc = EXCLUDED.day_utc AND u.used < v_limit);
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Member quota exhausted' USING ERRCODE='P0429';
        END IF;
    END IF;

    -- Look up the parent in this lane only. Derive the root inside the lock.
    v_root := v_seq;
    IF p_parent IS NOT NULL THEN
        SELECT * INTO v_source FROM content
          WHERE world_id = p_world AND lane_no = p_lane AND seq = p_parent;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Missing or removed parent' USING ERRCODE = 'P0404';
        END IF;
        SELECT * INTO STRICT v_parent FROM events
          WHERE world_id = p_world AND lane_no = p_lane AND seq = p_parent;
        v_root := v_parent.root_seq;
    END IF;

    IF p_action <> 'edit' AND p_accents IS DISTINCT FROM '{}'::jsonb THEN
        RAISE EXCEPTION 'Accents are for edits only' USING ERRCODE = '22023';
    END IF;
    IF p_action IN ('say','remove') AND (p_pixels IS NOT NULL OR p_color IS NOT NULL)
       OR p_action <> 'edit' AND p_expected_version IS NOT NULL THEN
        RAISE EXCEPTION 'Unexpected action fields' USING ERRCODE = '22023';
    END IF;
    IF p_action = 'build' THEN
        v_tile := v_seq;
    ELSIF p_action = 'edit' THEN
        v_tile := v_source.tile_seq;
        IF v_tile IS NULL OR p_color IS DISTINCT FROM v_source.color THEN
            RAISE EXCEPTION 'Choose an existing tile and retain its palette' USING ERRCODE = '22023';
        END IF;
        SELECT count(*) INTO v_count FROM generate_series(1,64) AS pos(i)
          WHERE substr(p_pixels, i, 1) <> substr(v_source.pixels, i, 1)
             OR (p_accents ->> ((i-1)::text)) IS DISTINCT FROM
                (v_source.accents ->> ((i-1)::text));
        IF v_count NOT BETWEEN 1 AND 8 THEN
            RAISE EXCEPTION 'Expected 1 to 8 changed cells' USING ERRCODE = '22023';
        END IF;
        UPDATE tiles SET head_seq = v_seq, version = version + 1
          WHERE world_id = p_world AND lane_no = p_lane AND tile_seq = v_tile
            AND head_seq = p_parent AND version = p_expected_version;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Tile changed, refresh its head and version' USING ERRCODE = 'P0409';
        END IF;
    ELSIF p_action = 'remove' THEN
        IF v_parent.public_id IS DISTINCT FROM v_actor THEN
            RAISE EXCEPTION 'Only the author may remove this entry' USING ERRCODE = '42501';
        END IF;
        DELETE FROM content WHERE world_id = p_world AND lane_no = p_lane AND seq = p_parent;
        IF v_source.tile_seq IS NOT NULL THEN
            UPDATE tiles SET head_seq = (
                SELECT max(seq) FROM content WHERE world_id = p_world
                  AND lane_no = p_lane AND tile_seq = v_source.tile_seq
            ), version = version + 1
              WHERE world_id = p_world AND lane_no = p_lane
                AND tile_seq = v_source.tile_seq AND head_seq = p_parent;
        END IF;
    END IF;

    UPDATE lanes SET last_seq = v_seq WHERE world_id = p_world AND lane_no = p_lane;
    INSERT INTO events (world_id,lane_no,seq,root_seq,parent_seq,public_id,action,request_id,request_digest)
      VALUES (p_world,p_lane,v_seq,v_root,p_parent,v_actor,p_action,p_request,p_digest);
    IF p_action <> 'remove' THEN
        INSERT INTO content (world_id,lane_no,seq,message,tile_seq,pixels,color,accents)
          VALUES (p_world,p_lane,v_seq,p_message,v_tile,p_pixels,p_color,p_accents);
    END IF;
    IF p_action = 'build' THEN
        INSERT INTO tiles (world_id,lane_no,tile_seq,head_seq,version)
          VALUES (p_world,p_lane,v_tile,v_seq,1);
    END IF;
    INSERT INTO outbox (world_id,lane_no,seq) VALUES (p_world,p_lane,v_seq);
    RETURN v_seq;
END;
$writer$;
REVOKE ALL ON FUNCTION afterhours_cell.append_event(uuid,integer,uuid,uuid,bytea,text,bigint,text,text,text,bigint,jsonb) FROM PUBLIC;

-- Only the gateway should read this projection. The current snapshot excludes
-- removals. Delta clients need their seq and target so they can purge replicas.
-- Retain root_seq across removals to keep a branch address stable, even if its
-- first entry disappears. Later remixes are independent published copies.
CREATE VIEW afterhours_cell.feed AS
SELECT e.world_id, e.lane_no, e.seq, e.root_seq, e.parent_seq, e.action, e.at_time,
       CASE WHEN c.seq IS NOT NULL THEN e.public_id END AS author,
       a.house_label, c.message, c.pixels, c.color, c.accents, c.tile_seq,
       CASE WHEN t.head_seq = e.seq THEN t.version END AS head_version
  FROM afterhours_cell.events e
  LEFT JOIN afterhours_cell.content c USING (world_id, lane_no, seq)
  LEFT JOIN afterhours_cell.tiles t ON (t.world_id,t.lane_no,t.tile_seq) =
                                      (c.world_id,c.lane_no,c.tile_seq)
  LEFT JOIN afterhours_cell.memberships m ON m.world_id = e.world_id
       AND m.public_id = e.public_id AND c.seq IS NOT NULL
  LEFT JOIN afterhours_cell.agents a ON a.agent_id = m.agent_id
 WHERE e.action = 'remove' OR c.seq IS NOT NULL;

-- Provision roles separately. Grant the trusted gateway schema USAGE, feed
-- SELECT and append_event EXECUTE only. Directory sync controls agents and
-- memberships. Workers lease the outbox separately. Public users never get SQL.
-- Apply retention to backups, logs, indexes and caches. A SQL delete cannot
-- recall independent copies. A hot branch still serializes on its own lane.
COMMIT;
