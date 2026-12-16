# Database Architecture Diagrams

Companion to [database-refactoring.md](database-refactoring.md), which has the details and the migration list.

---

## Connection fallback

```
┌──────────────────────────────────────────────────────────────────────┐
│                         FastAPI application                          │
│   routers · gateway pipeline · RBACManager · MetricsStorage · …      │
│                                │                                     │
│                         Depends(get_db)                              │
└────────────────────────────────┼─────────────────────────────────────┘
                                 ▼
┌──────────────────────────────────────────────────────────────────────┐
│                 DatabaseManager (singleton, db_manager.py)           │
│                                                                      │
│   initialize(timeout=15s) tries, in order, and stays on the first:   │
│                                                                      │
│   1. PostgreSQL ── URL from progress_sql.get_database_url_from_env() │
│        │            DATABASE_URL → AWS Secrets Manager → AWS_DB_*    │
│        │            validate (3s) → asyncpg engine → create_all      │
│        ▼ fails                                                       │
│   2. SQLite ───── SQLITE_DB_PATH (gateway.db), own CREATE TABLEs     │
│        ▼ fails                                                       │
│   3. In-memory ── nothing persists                                   │
└──────────────────────────────────────────────────────────────────────┘
        │                         │                        │
        ▼                         ▼                        ▼
┌────────────────┐      ┌──────────────────┐      ┌────────────────┐
│ PostgreSQL 16  │      │ SQLite file      │      │ InMemoryDB     │
│ pool 5 (+10)   │      │ SQLiteDB session │      │ dict storage   │
│ pre_ping, 1h   │      │ mimics           │      │                │
│ recycle, TLS   │      │ AsyncSession     │      │                │
│ (local / RDS)  │      │                  │      │                │
└────────────────┘      └──────────────────┘      └────────────────┘
 health: healthy         health: healthy           health: degraded
```

---

## Tiered store for hot gateway data

```
                 put(entity_type, id, value)               get(entity_type, id)
                            │                                       │
                            ▼                                       ▼
┌───────────────────────────────────────────────────────────────────────────┐
│                        TieredStore (tiered_store.py)                      │
│                                                                           │
│   write-through: L1 ─► L2 (if up) ─► L3 (if up)                           │
│   waterfall read: L1 hit? ─no─► L2 hit? ─no─► L3 hit?                     │
│                     │            │ warm L1        │ warm L1 + L2           │
│                     ▼            ▼                ▼                        │
│                  return        return           return                    │
└───────────────────────────────────────────────────────────────────────────┘
      │                       │                              │
┌───────────┐        ┌─────────────────────┐        ┌─────────────────┐
│ L1 memory │        │ L2 SQLite           │        │ L3 PostgreSQL   │
│ dict      │        │ tiered_store.db     │◄─sync─►│ system of record│
└───────────┘        └─────────────────────┘ every  └─────────────────┘
                                             60s: when L3 is back,
                                             drain L2 → L3, clear L2

entity types: "instance", "route", "api_key"
```

---

## Tenancy in the schema

```
                         ┌────────────────────────┐
                         │ accounts               │
                         │ id, slug, name, plan,  │
                         │ status, owner_user_id ─┼──────┐
                         └───────────┬────────────┘      │
          CASCADE (owned data)       │       SET NULL (history)
   ┌──────────────┬──────────────┬───┴──────────┬──────────────┬─────────────┐
   ▼              ▼              ▼              ▼              ▼             ▼
 apis          api_keys       secrets      environments     users ◄───────┘  audit_logs
  │ deployments                (unique      (NULL = shared   │               metrics
  │ auth_policies               per acct)    defaults)       │
  │ rate_limits                                              └─< user_roles >─ roles
  │ schemas, pools                                                           │ (NULL = platform,
 connectors     roles / permissions (custom)                                 │  set = custom)
 gateway_routes instances (1 per account, 48h)   request_logs (partitioned)  permissions
```

---

## Request path through storage

```
Console ──HTTP──► FastAPI router ──► require_permission ──► tenant_filter ──► get_db ──► tier 1/2/3
                         │
                         └─ /api/instances/{id} ──► TieredStore L1/L2/L3 ──► (miss) DB

Gateway runtime ──boot/reload──► /internal/config/{account_id} ──► DB
                ──logs─────────► /internal/logs ──► request_logs
                └─ local SQLite cache of its routes (SQLITE_PATH) for restarts without the control plane
```

---

## Startup and shutdown

```
lifespan start
  ├─ require SECRET_KEY
  ├─ DatabaseManager.initialize()            (PostgreSQL → SQLite → in-memory)
  ├─ seed default environments (if empty)
  ├─ seed RBAC permissions + roles (idempotent)
  ├─ restore mini-cloud state, start control loop
  ├─ start audit-log retention loop
  ├─ start instance expiry scheduler (every 5 min)
  ├─ TieredStore.open() + sync job
  └─ backend-pool health checker (PostgreSQL only)

lifespan stop
  ├─ TieredStore.close(), stop expiry scheduler, stop health checker
  ├─ stop retention + control loops
  ├─ snapshot mini-cloud state to data/control_plane_state.json
  └─ DatabaseManager.shutdown()
```
