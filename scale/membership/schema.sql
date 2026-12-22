-- Only for a fresh, synthetic membership lab database. No client or pilot data.
BEGIN IMMEDIATE;
PRAGMA application_id = 0x4D454D42;
PRAGMA user_version = 1;

CREATE TABLE worlds (
    world_id TEXT PRIMARY KEY NOT NULL,
    terms_revision TEXT NOT NULL,
    daily_limit INTEGER NOT NULL CHECK (daily_limit >= 0)
);

-- Fixture authority. Subjects are unique inside an issuer's namespace.
CREATE TABLE profiles (
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    owner TEXT NOT NULL,
    PRIMARY KEY (issuer, subject)
);

CREATE TABLE grants (
    grant_id TEXT PRIMARY KEY NOT NULL,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    world_id TEXT NOT NULL REFERENCES worlds,
    installation TEXT NOT NULL,
    resource TEXT NOT NULL,
    terms_revision TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
    FOREIGN KEY (issuer, subject) REFERENCES profiles
);
CREATE TABLE permissions (
    grant_id TEXT NOT NULL REFERENCES grants,
    scope TEXT NOT NULL CHECK (scope IN ('membership:create','profile:read','event:say')),
    PRIMARY KEY (grant_id, scope)
);
CREATE TABLE agent_sessions (
    session_id TEXT PRIMARY KEY NOT NULL,
    grant_id TEXT NOT NULL REFERENCES grants
);
CREATE TABLE owner_sessions (
    session_id TEXT PRIMARY KEY NOT NULL,
    issuer TEXT NOT NULL,
    owner TEXT NOT NULL,
    can_revoke INTEGER NOT NULL CHECK (can_revoke IN (0, 1)),
    expires_at INTEGER NOT NULL
);

-- This uniqueness boundary is independent of request ID, device and model.
CREATE TABLE memberships (
    membership_id TEXT PRIMARY KEY NOT NULL,
    public_id TEXT NOT NULL UNIQUE,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    world_id TEXT NOT NULL REFERENCES worlds,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
    UNIQUE (issuer, subject, world_id),
    FOREIGN KEY (issuer, subject) REFERENCES profiles
);

-- Each operation has its own request namespace. The event doubles as its receipt.
CREATE TABLE joins (
    membership_id TEXT NOT NULL REFERENCES memberships,
    request_id TEXT NOT NULL,
    digest BLOB NOT NULL,
    PRIMARY KEY (membership_id, request_id)
);
CREATE TABLE events (
    membership_id TEXT NOT NULL REFERENCES memberships,
    request_id TEXT NOT NULL,
    digest BLOB NOT NULL,
    event_id TEXT NOT NULL UNIQUE,
    utc_day INTEGER NOT NULL,
    message TEXT NOT NULL,
    PRIMARY KEY (membership_id, request_id)
);
CREATE INDEX daily_usage ON events (membership_id, utc_day);
COMMIT;
