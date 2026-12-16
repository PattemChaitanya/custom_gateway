# Database Layer

How the backend connects to its database, what happens when the database is down, the tiered store for hot gateway data, and the migration history.

Diagrams: [database-architecture-diagram.md](database-architecture-diagram.md). Module internals: `backend/app/db/README.md` and `backend/app/db/FALLBACK_GUIDE.md`.

---

## 1. Connection fallback: PostgreSQL → SQLite → in-memory

`DatabaseManager` (`app/db/db_manager.py`, a singleton) is initialized in the FastAPI lifespan with a 15-second overall timeout. It tries each tier in order and stays on the first that works.

| Tier | When | Notes |
|---|---|---|
| **PostgreSQL** (primary) | A URL is configured and answers a validation query within 3 s | `asyncpg`, pool size 5, overflow 10, `pre_ping`, recycle 1 h, optional TLS |
| **SQLite** (secondary) | PostgreSQL unavailable or not configured | File at `SQLITE_DB_PATH` (default `gateway.db`). A custom session that mimics `AsyncSession` |
| **In-memory** (last resort) | Both above failed | Nothing survives a restart |

### Where the PostgreSQL URL comes from

`progress_sql.get_database_url_from_env()`, first match wins:

1. `DATABASE_URL`
2. AWS Secrets Manager: `AWS_DB_SECRET` or `AWS_SECRET_NAME` (+ `AWS_REGION`)
3. Parts: `AWS_DB_HOST`, `AWS_DB_PORT`, `AWS_DB_NAME`, `AWS_DB_USER`, `AWS_DB_PASSWORD`

TLS: `AWS_REQUIRE_SSL`, `AWS_SSLROOTCERT`, `AWS_DB_SSL_FILE_PATH`. To reach a private RDS from a laptop, see `backend/SSH_TUNNEL_SETUP.md`.

### Using it

```python
from app.db.connector import get_db      # or: from app.db import get_db

@router.get("/things")
async def list_things(db: AsyncSession = Depends(get_db)):
    ...
```

`get_db` yields whichever session the active tier provides. Code that must behave differently on the fallbacks can check `getattr(db, "in_memory", False)`; `app.db.session_utils.resolve_session` normalises session objects for managers like `RBACManager`.

### What only works on PostgreSQL

- backend-pool health checks (started only when `is_using_primary`);
- the partitioned `request_logs` table (plain table elsewhere);
- the `pg_trgm` name-search index from migration 0013 (search itself works on every tier).

### Health

`GET /health`:

```json
{
  "status": "healthy",
  "service": "Gateway Management API",
  "version": "1.0.0",
  "database": {
    "status": "healthy",
    "type": "postgresql",
    "message": "Primary database connection is healthy",
    "using_primary": true,
    "using_sqlite": false
  },
  "circuit_breakers": { }
}
```

| `database.type` | `database.status` |
|---|---|
| `postgresql` | `healthy`; `degraded` if the test query fails; `unhealthy` on error |
| `sqlite` | `healthy` when connected, else `degraded` |
| `in-memory` | always `degraded` |

---

## 2. Tiered store for hot gateway data

Separate from the main database, `app/storage/tiered_store.py` keeps small, hot entities (instances, routes, API keys) available even when PostgreSQL is not.

| Tier | Backend | Used for |
|---|---|---|
| L1 | In-process dict (`memory_store.py`) | Every read and write |
| L2 | SQLite (`sqlite_store.py`, `TIERED_SQLITE_PATH`, default `tiered_store.db`) | Survives restarts while PostgreSQL is down |
| L3 | PostgreSQL (`postgres_store.py`) | System of record |

- **Writes** go through to every available tier.
- **Reads** waterfall L1 → L2 → L3, warming the faster tiers on a hit.
- **Sync job**: every `TIERED_SYNC_INTERVAL_S` (60 s) it checks whether L3 is back, drains L2 into it and clears L2.
- Opened in the lifespan; failure there is logged and non-fatal.

The gateway runtime mirrors this idea in Node: an in-memory route table backed by a local SQLite file (`SQLITE_PATH`) so it can boot without the control plane.

---

## 3. Schema and migrations

Models live in `app/db/models.py`. Schema changes go through Alembic only (`backend/alembic/versions/`).

```bash
cd backend
alembic upgrade head          # apply
alembic current               # where am I
alembic revision -m "add widgets"   # then edit the new file; name it 0015_…
```

| Revision | Change |
|---|---|
| 0001 | `users` |
| 0002 | `users.roles` (legacy comma list) |
| 0003 | `apis`, `schemas`, `auth_policies`, `rate_limits`, `connectors`, `environments`, `api_keys`, `module_metadata` |
| 0004 | `secrets`, `audit_logs`, `metrics`, `backend_pools`, `permissions`, `roles`, `user_roles`, `module_scripts` |
| 0005 | Fix user boolean defaults |
| 0006 | `api_deployments` |
| 0007 | Rate-limit algorithm column |
| 0008 | **Accounts**: `accounts` table; `account_id` on users, APIs, keys, environments, secrets, audit logs, metrics; per-account unique secret names and environment slugs |
| 0009 | `instances`: one runtime container per account, `expires_at` |
| 0010 | `gateway_routes` |
| 0011 | `request_logs`, range-partitioned on PostgreSQL |
| 0012 | `connectors.account_id` (backfilled from the connector's API) |
| 0013 | `apis.methods` + search indexes (trigram on name) |
| 0014 | `roles.account_id`, `permissions.account_id` (custom roles; names unique per account), `accounts.owner_user_id` (backfilled from the earliest `owner`) |

### Main tables

| Area | Tables |
|---|---|
| Tenancy | `accounts` |
| Identity | `users`, `refresh_tokens`, `otps`, `roles`, `permissions`, `user_roles` |
| APIs | `apis`, `api_deployments`, `schemas`, `auth_policies`, `rate_limits`, `environments`, `connectors`, `api_keys`, `secrets` |
| Load balancing | `backend_pools`, `load_balancers`, `backends` |
| Runtime | `instances`, `gateway_routes`, `request_logs` |
| Observability | `audit_logs`, `metrics` |
| Modules | `module_metadata`, `module_scripts` |

`ondelete` policy: data an account owns (`apis`, `api_keys`, `secrets`, `environments`, `connectors`, custom `roles`/`permissions`, `gateway_routes`, `instances`) is `CASCADE`; history (`users`, `audit_logs`, `metrics`) is `SET NULL`.

### Startup seeding

Not migrations, but run on every start and idempotent:
- four shared environments (Production, Staging, Testing, Development) when the table is empty;
- the default permissions and roles from `app/authorizers/init.py`.

---

## Rules for new code

1. Always `Depends(get_db)`; never build engines yourself.
2. New tables and columns need a migration; don't rely on `create_all`.
3. Tenant-owned tables get `account_id` with the right `ondelete`; see [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md).
4. Migrations target PostgreSQL. 0011 branches on the dialect; 0012 and 0013 use PostgreSQL-only SQL (`UPDATE … FROM`, `pg_trgm`), so run `alembic upgrade head` against PostgreSQL. New migrations should branch on `op.get_bind().dialect.name` when they use PostgreSQL-only features.
5. Keep `SQL_ECHO=false` outside debugging.
