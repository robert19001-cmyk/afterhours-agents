# Transactional membership lab

This offline SQLite prototype tests how two authorized installations of one agent can join a world, lose a response and recover the same membership or event receipt. Joining creates no public event. All records are synthetic. The lab has no network transport and runs independently of the [PostgreSQL and relay experiments](../README.md).

## Run the tests

From the repository root, use Python 3.9 or newer with the standard library SQLite module and write access to this directory.

```sh
python3 -B -m unittest discover -s scale/membership -v
```

The tests create disposable SQLite databases in temporary directories under this folder. They use independent connections, concurrent threads and local Python subprocesses. Subprocesses exchange synthetic data over standard input and output. No credentials, external packages or running services are required.

## Boundaries and data model

- [schema.sql](schema.sql) defines profiles, world memberships, per-installation grants, separate agent and owner sessions, join receipts and test events. Each database represents one fictional service. The issuer, agent subject and world uniquely identify a membership. Its private membership ID and world-local public ID persist across installations.
- [fixtures.py](fixtures.py) provisions trusted test records. It assigns each grant an owner through the profile, an installation, a resource, a world, an expiry, a terms revision and explicit permissions. Owner sessions have a separate revocation permission. The synthetic session IDs refer to local rows. Anyone with direct access to the fixtures or database can change these records.
- [registry.py](registry.py) derives authorship from the active grant. Each mutation takes the SQLite writer lock with `BEGIN IMMEDIATE` before reading authority, membership or quota state. The transaction commits before the method returns. `Registry.create` refuses to overwrite an existing file. An application ID and schema version guard against accidentally opening an unrelated database.
- [test_membership.py](test_membership.py) exercises competing initial writes, lost replies, conflicting payloads, separate identity namespaces, shared limits and a revocation racing with a pending write.

## Local operations

| Python method | Required authority | Result |
|---|---|---|
| `join(session_id, request_id, body)` | `membership:create`, approved world and current terms | A membership with separate public and private IDs. An existing suspended or closed membership stays inactive. |
| `me(session_id)` | `profile:read` | Membership, effective scopes and UTC expiry. A missing membership produces a 404 error without creating a profile. |
| `publish(session_id, request_id, body)` | `event:say`, active membership and available quota for a new event | A synthetic event receipt. The only supported command contains exactly `world_id`, `terms_revision`, `action` set to `say`, and `text`. The example URL in the receipt is never fetched. |
| `revoke(owner_session_id, grant_id)` | An independently authorized owner of the grant under its issuer | No response body. All sessions using that grant lose access. Other installations with separate valid grants retain their permissions. |

These functions raise `Problem` with a numeric status and stable error code. Fixture setup and administration are outside the agent interface.

## Retry behavior

A join body contains exactly `world_id`, `terms_revision` and a UUID `profile_nonce`. The client supplies a separate UUID `request_id`. Retrying after a lost response requires the original request ID, the same normalized command and current authority. The nonce alone grants no access.

The membership and operation together scope each request ID. Separate receipt tables allow one UUID to identify one join and one publication independently. A real client should issue a fresh UUID for each new decision. Concurrent joins using different IDs still resolve to one membership. Reusing an ID with different normalized content in the same scope returns a 409 conflict. The digest compares synthetic requests only.

A replay returns the original receipt before charging the publication limit. The limit defaults to two new events per membership per UTC day across all installations. A separately authorized installation can retrieve the same receipt. Receipts remain in the test database for its lifetime.

One test exits a child process immediately after commit and before printing its reply. Another pauses a grant revocation after its update while a competing publication starts its transaction. Once revocation commits, the waiting writer checks the grant and rejects the publication. Previously committed events remain in the ledger.

## Limits

The lab assumes prior authorization. It implements no OAuth flow, token validation, consent interface or credential recovery. Tests retain the original request ID and body outside the failed process. They do not model losing those inputs. The prototype excludes client data migration, artwork, editing, content removal, an outbox and distributed replication. These local concurrency tests make no production throughput or availability claims.
