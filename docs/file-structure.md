# File Structure

The actual layout of the repository. For what each part does at runtime, see [gateway-data-plane.md](gateway-data-plane.md) and [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md).

---

## Root

```
Gateway management/
├── backend/                  # FastAPI control plane + legacy /gw data plane (Python 3.13)
├── frontend/                 # React + TypeScript + MUI console (Vite)
├── gateway-runtime/          # Per-account Node.js/Express gateway, run as a Docker container
├── docs/                     # This documentation
├── scripts/                  # deploy.sh, ec2-setup.sh (EC2 deployment helpers)
├── design-interview/         # Design notes
├── .claude/launch.json       # Dev-server launch configs (backend, frontend, gateway-runtime)
├── docker-compose.yml        # Local stack: postgres, redis, backend, frontend (+ runtime image build)
├── docker-compose.prod.yml   # Production compose
├── version.md                # V1 / V2 / V3 roadmap
└── README.md
```

---

## Backend (`backend/`)

```
backend/
├── app/
│   ├── main.py                    # App factory: lifespan (DB init, RBAC seed, schedulers), middleware, routers
│   ├── logging_config.py          # structlog + stdlib JSON logging
│   │
│   ├── api/                       # Management API (control plane)
│   │   ├── tenancy.py             # Account-isolation helpers: tenant_filter, ensure_same_account, roles
│   │   ├── accounts.py            # /api/accounts: CRUD, usage, members (add/role/remove)
│   │   ├── auth/                  # /auth: register (incl. "create my own account"), login, refresh,
│   │   │                          #   logout, OTP/email codes, /auth/me, email-available
│   │   │   └── auth_dependency.py # get_current_user + the account-membership gate
│   │   ├── user.py                # /user: list, me, get, update, delete (account-scoped)
│   │   ├── authorizers.py         # /api/authorizers: roles, permissions, user-role assignment
│   │   ├── apis/                  # /apis: API CRUD + search, and sub-routers:
│   │   │   ├── router.py          #   list (?q= search), create, get, update, delete
│   │   │   ├── crud.py            #   queries, search_terms(), methods column upkeep
│   │   │   ├── _helpers.py        #   get_api_or_404(db, api_id, account_id)
│   │   │   ├── deployment_router.py   # /apis/{id}/deployments, /status
│   │   │   ├── auth_policy_router.py  # /apis/{id}/auth-policies
│   │   │   ├── rate_limit_router.py   # /apis/{id}/rate-limits
│   │   │   ├── schema_router.py       # /apis/{id}/schemas
│   │   │   └── lb_router.py           # /apis/{id}/backend-pools
│   │   ├── keys/router.py         # /api/keys + /api/keys/environments (the live keys router)
│   │   ├── keys.py                # Older keys module; shadowed by the keys/ package, not served
│   │   ├── secrets.py             # /api/secrets (Fernet-encrypted, per-account names)
│   │   ├── connectors.py          # /api/connectors + /test
│   │   ├── gateway_routes.py      # /api/gateway-routes: runtime route table, triggers hot reload
│   │   ├── instances.py           # /api/instances/{account_id}: runtime container status + TTL
│   │   ├── request_logs.py        # /api/request-logs (+ /summary) for the Metrics page
│   │   ├── internal.py            # /internal/config, /internal/logs (called by runtimes, X-Account-Secret)
│   │   ├── audit_logs.py          # /api/audit-logs + retention loop
│   │   ├── admin.py               # /api/admin/init-rbac, /rbac-status
│   │   └── mini_cloud.py          # /mini-cloud/* (requires controlplane:read)
│   │
│   ├── gateway/                   # Data plane (FastAPI side)
│   │   ├── router.py              # /gw/{account_slug}/{api_id}/{path} and legacy /gw/{api_id}/{path}
│   │   ├── pipeline.py            # enforce_auth / api-key rpm / rate limit / body size / schema
│   │   ├── resolver.py            # Account + API lookup, lifecycle, target URL resolution
│   │   ├── proxy.py               # Pooled httpx proxy + per-target circuit breakers
│   │   ├── secret_injector.py     # ${secret:name} resolution for connectors
│   │   ├── metering.py            # Plan quotas (free/pro/enterprise), usage recording
│   │   ├── instance_manager.py    # Docker SDK: provision / deprovision runtime containers
│   │   ├── expiry_scheduler.py    # APScheduler job reaping instances past their 48h TTL
│   │   └── reload.py              # POST {gateway_url}/internal/reload after route changes
│   │
│   ├── storage/                   # Tiered key/value store for hot entities
│   │   ├── tiered_store.py        # L1 → L2 → L3 waterfall reads, write-through, L2→L3 sync job
│   │   ├── memory_store.py        # L1: in-process dict
│   │   ├── sqlite_store.py        # L2: local SQLite (TIERED_SQLITE_PATH)
│   │   ├── postgres_store.py      # L3: PostgreSQL
│   │   └── backend.py             # StorageBackend protocol
│   │
│   ├── control_plane/             # Mini-cloud simulation (see mini-cloud-platform-contract.md)
│   │   ├── discovery.py           # ServiceRegistry: TTL heartbeats, routing strategies
│   │   ├── scheduler.py           # Job queue: leases, retries with backoff, DLQ
│   │   ├── autoscaler.py          # queue_depth + latency_p95 driven, cooldown + hysteresis
│   │   ├── runtime.py             # Singletons, snapshot/restore, control-loop tick
│   │   ├── policies.py            # Hot-reloadable JSON policy (config/policies.v1.json)
│   │   ├── failure_injection.py   # Chaos helpers
│   │   └── contracts.py           # Typed platform contract served at /mini-cloud/contract
│   │
│   ├── authorizers/               # RBAC used by every router
│   │   ├── rbac.py                # RBACManager, require_permission(), require_role()
│   │   ├── init.py                # Default permissions + roles, seeded idempotently at startup
│   │   ├── middleware.py          # Authorization middleware registration
│   │   └── policies.py            # PolicyEngine (ABAC helpers)
│   ├── authorization/             # Older RBAC/ABAC helpers (abac.py, decorators.py)
│   │
│   ├── rate_limiter/              # Production rate limiting
│   │   ├── algorithms.py          # FixedWindow, SlidingWindow, TokenBucket (Redis, in-memory fallback)
│   │   ├── dependencies.py        # management_rate_limit dependency (MGMT_RATE_LIMIT)
│   │   ├── manager.py             # RateLimit row CRUD
│   │   └── middleware.py          # Global limit middleware
│   ├── rate_limiting/             # DEPRECATED: test-only shims
│   │
│   ├── load_balancer/             # algorithms.py, pool.py (BackendPoolManager), health.py
│   ├── load_balancing/            # DEPRECATED: compatibility wrappers for old tests
│   │
│   ├── security/                  # encryption.py (Fernet), secrets.py, api_keys.py (salted SHA-256)
│   ├── metrics/                   # prometheus.py, middleware.py, storage.py (MetricsStorage)
│   ├── logging/                   # audit.py, db_handler.py, cleanup.py
│   ├── middleware/                # audit.py, request_id.py, request_logging.py
│   ├── validation/                # validators.py, sanitizers.py, middleware.py (body size, depth)
│   ├── connectors/                # database.py, queue.py, storage.py, manager.py
│   │
│   └── db/
│       ├── models.py              # SQLAlchemy models (Account, User, API, Role, Instance, …)
│       ├── db_manager.py          # DatabaseManager: PostgreSQL → SQLite → in-memory
│       ├── connector.py           # get_db dependency (compat layer over DatabaseManager)
│       ├── progress_sql.py        # Building/validating the PostgreSQL URL from env / AWS
│       ├── sqlite_db.py           # SQLite fallback session
│       ├── inmemory.py            # In-memory fallback session
│       └── session_utils.py       # resolve_session helper
│
├── alembic/versions/              # 0001 … 0014 (see database-refactoring.md)
├── config/policies.v1.json        # Mini-cloud routing policy (hot-reloaded)
├── data/control_plane_state.json  # Mini-cloud snapshot, written on shutdown
├── scripts/                       # seed_rbac.py, generate_env.py, cleanup_logs.py,
│                                  #   cleanup_refresh_tokens.py, verify_installation.py, …
├── tests/                         # 35 pytest modules + conftest.py
├── requirements.txt, pytest.ini, alembic.ini, Dockerfile
└── README.md, TESTING.md, SSH_TUNNEL_SETUP.md, TUNNEL_QUICKSTART.md
```

Local artefacts you may see but should not commit: `gateway.db*`, `tiered_store.db`, `test_audit_storage.db*`, `_debug_output.txt`, `_filter_out.txt`.

---

## Gateway runtime (`gateway-runtime/`)

One container per account, started by `instance_manager.py`. TypeScript, compiled to `dist/`.

```
gateway-runtime/src/
├── index.ts               # Boot: load config, build routes, start log flusher, 48h self-termination
├── boot.ts                # GET /internal/config/{account_id} from the control plane (SQLite fallback)
├── config.ts              # Env: ACCOUNT_ID, GATEWAY_PORT, REDIS_URL, CONTROL_PLANE_URL,
│                          #   ACCOUNT_SECRET, SQLITE_PATH
├── routeRegistry.ts       # Swappable Express router rebuilt on every reload
├── internal/health.ts     # GET  /internal/health
├── internal/reload.ts     # POST /internal/reload (X-Account-Secret)
├── middleware/            # auth.ts, rateLimit.ts (Redis sorted-set sliding window),
│                          #   validate.ts (Ajv), sanitize.ts, proxy.ts
├── logger/logBuffer.ts    # Batches request logs to POST /internal/logs
├── storage/               # memory.ts (L1), sqlite.ts (L2), index.ts
├── redisClient.ts
└── types.ts
```

---

## Frontend (`frontend/src/`)

```
src/
├── AppRoutes.tsx               # Route table (public pages + ProtectedRoute group)
├── pages/
│   ├── Home, Login, Register, ResetPassword, VerifyOtp
│   │                            # Register has the "root user of your own account" checkbox
│   ├── Dashboard.tsx            # Stats, status distribution, quota card, instance card
│   ├── Routes.tsx               # /apis list with debounced search (?q=)
│   ├── CreateAPI.tsx + CreateAPI/   # Create/edit form; resource + method dialogs
│   ├── APIDetail.tsx + apiDetail/validation.ts
│   │                            # Tabs (in ?tab=): deployments, auth policies, rate limits,
│   │                            #   schemas, backend pools
│   ├── APIKeys, Secrets, Environments, Connectors
│   ├── Authorizers.tsx + Authorizers/   # Roles, permissions, user-role dialogs
│   ├── Users.tsx                # Users of your account (all users for a superuser)
│   ├── AccountSettings.tsx      # /account: your account, usage meter, members
│   ├── Accounts.tsx             # /accounts: all accounts (superuser)
│   ├── AuditLogs, Metrics, MiniCloud
├── components/
│   ├── ProtectedRoute.tsx       # Auth redirect + "not a member of any account yet" screen
│   ├── AccountMembers.tsx       # Add/change/remove account members
│   ├── AppBreadcrumbs.tsx       # Breadcrumbs from the URL (API names, tabs)
│   ├── Notice.tsx               # Auto-dismissing Alert
│   ├── Header, Sidebar, PageWrapper, PermissionGuard, Skeletons, ThemeToggle, ApiList
├── hooks/
│   ├── useAuth.ts               # Zustand auth store (profile incl. account_id)
│   ├── usePermissions.ts        # hasPermission / hasRole / isSuperuser
│   ├── useQueryCache.ts         # Fetch cache + refetch
│   ├── useTabParam.ts           # Selected tab kept in ?tab=<slug>
│   └── useDebouncedValue.ts
├── services/                    # Typed axios clients: api, auth, accounts, apis, apiKeys, secrets,
│                                #   connectors, authorizers, users, auditLogs, metrics, miniCloud
├── contexts/ThemeContext.tsx
├── mocks/                       # MSW handlers for tests
└── __tests__/                   # Vitest + Testing Library (11 files)
```

---

## Backend test layout (`backend/tests/`)

| Area | Files |
|---|---|
| Gateway end-to-end | `test_e2e_gateway.py` |
| Mini-cloud | `test_mini_cloud_*.py` (12), `test_scheduler_autoscaler.py`, `test_control_plane_persistence.py` |
| Auth | `test_auth.py`, `test_auth_expiry.py`, `test_mobile_otp.py`, `test_refresh_pruning.py` |
| RBAC | `test_authorization.py`, `test_rbac.py` |
| Rate limiting / LB | `test_rate_limiting.py`, `test_load_balancing.py` |
| Security | `test_api_keys.py`, `test_secrets.py`, `test_validation.py` |
| Observability | `test_audit_logging.py`, `test_audit_logs_api.py`, `test_audit_logs_fallback_storage.py`, `test_audit_middleware.py`, `test_metrics.py` |
| CRUD / integration | `test_api_crud.py`, `test_api_integration.py`, `test_connectors.py` |
| Database | `test_progress_sql.py`, `test_add_postgres_users.py` |
