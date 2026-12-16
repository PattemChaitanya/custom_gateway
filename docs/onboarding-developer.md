# Developer Onboarding

Get the gateway platform running locally, sign in, and know where to look next.

See [file-structure.md](file-structure.md) for the layout and [README.md](README.md) for the full docs index.

---

## What you are running

| Part | Tech | Default port |
|---|---|---|
| **Control plane**: management API, `/gw` proxy, mini-cloud | FastAPI (`backend/`) | 8000 |
| **Console** | React + Vite + MUI (`frontend/`) | 5173 |
| **Gateway runtime**, one container per account | Node.js + Express (`gateway-runtime/`) | 5000–5999 |
| PostgreSQL 16 | optional: SQLite / in-memory fallback | 5432 |
| Redis 7 | optional: rate limiting falls back to in-memory | 6379 |

## Prerequisites

- Python 3.13+
- Node.js 20+
- Docker + Docker Compose (needed for PostgreSQL/Redis containers and for per-account runtime containers)

---

## Option A: Docker Compose

```bash
docker compose build gateway-runtime   # builds flowgate-gateway-runtime:latest (build-only profile)
docker compose up --build
```

| Service | URL |
|---|---|
| Console | http://localhost:5173 |
| API docs (Swagger) | http://localhost:8000/docs |
| Health | http://localhost:8000/health |
| Prometheus metrics | http://localhost:8000/metrics |

The backend mounts `/var/run/docker.sock` so it can start runtime containers on the `flowgate_net` network.

---

## Option B: Manual setup

### 1. Infrastructure

Start PostgreSQL and Redis however you like, for example only those two services from compose:

```bash
docker compose up -d db redis
```

### 2. Backend

```bash
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

python scripts/generate_env.py    # OVERWRITES backend/.env: JWT_SECRET, REFRESH_TOKEN_SALT,
                                  #   DATABASE_URL=sqlite (dev.db), SQL_ECHO
# then add SECRET_KEY=<long random string> to .env, and point DATABASE_URL at
# PostgreSQL if you want it, e.g. postgresql+asyncpg://gateway:gateway_dev@localhost:5432/gateway
alembic upgrade head              # PostgreSQL only; head = 0014_account_roles_owner
uvicorn app.main:app --reload --port 8000
```

Migrations 0012 and 0013 use PostgreSQL-only SQL. If you run on the SQLite fallback, skip `alembic`: the SQLite layer creates its own tables at startup.

On startup the backend:
1. connects to the database (PostgreSQL → SQLite → in-memory, see [database-refactoring.md](database-refactoring.md)),
2. seeds the default environments and the default RBAC roles and permissions (no separate seed step needed),
3. restores mini-cloud state and starts the control loop, the audit-log retention loop, the instance expiry scheduler and the tiered-store sync job.

`SECRET_KEY` is required: the server refuses to start without it.

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

The console runs on http://localhost:5173. CORS allows `localhost:5173` and `localhost:3000`.

### 4. Gateway runtime (optional, for working on the runtime itself)

```bash
cd gateway-runtime
npm install
npm run build
npm start          # or: npm run dev
```

It needs `ACCOUNT_ID`, `ACCOUNT_SECRET`, `CONTROL_PLANE_URL`, `REDIS_URL`, `GATEWAY_PORT`, `SQLITE_PATH`. In normal use the backend starts it in Docker; you rarely run it by hand.

### Using the desktop app's preview

`.claude/launch.json` has ready-made configs: `backend` (port 8000, local PostgreSQL credentials `gateway`/`gateway_dev`), `frontend` (5173), `gateway-runtime` (5000), plus `backend-8001` and `frontend-3000` for running a second copy.

---

## First sign-in

1. Open http://localhost:5173/register.
2. **The first user ever registered becomes a platform superuser** (`is_superuser=true`, role `admin`). Superusers see every account.
3. Every later user picks on the sign-up form:
   - **"Do you want to be the root user of your own account?" ticked**: a new account is created (slug from the email's local part) and the user becomes its root owner with the `owner` role.
   - **Unticked**: the user is *pending*. They can sign in, but every page shows "not a member of any account yet" until an account owner adds them under **Account → Members**.

Details: [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md).

> `FIRST_SUPERUSER_EMAIL` / `FIRST_SUPERUSER_PASSWORD` appear in `docker-compose.yml` but the backend does not read them today. Create the first user through `/register`.

---

## Environment variables

### Backend: core

| Variable | Default | Purpose |
|---|---|---|
| `SECRET_KEY` | **required** | Signing and key derivation |
| `JWT_SECRET`, `JWT_ALGORITHM` | – / `HS256` | Access-token signing |
| `ENCRYPTION_KEY` | derived | Fernet key for secrets; derived from `SECRET_KEY` + `ENCRYPTION_SALT` when blank |
| `ENCRYPTION_SALT` | `gateway-salt` | PBKDF2 salt |
| `GRANT_ADMIN_ON_REGISTER` | `false` | Dev only: make **every** new user a superuser |
| `REFRESH_TOKEN_SALT` | – | Hashing of stored refresh tokens |
| `COOKIE_DOMAIN`, `COOKIE_SAMESITE` | – | Refresh-token cookie settings |
| `MAX_REFRESH_TOKENS_PER_USER` | – | Prunes old refresh tokens |
| `OTP_SALT`, `OTP_MAX_ATTEMPTS`, `OTP_RESEND_COOLDOWN_SECONDS` | – | OTP / email codes |

### Backend: database

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Explicit URL, e.g. `postgresql+asyncpg://gateway:gateway_dev@localhost:5432/gateway` |
| `AWS_DB_SECRET` / `AWS_SECRET_NAME`, `AWS_REGION` | Read credentials from AWS Secrets Manager |
| `AWS_DB_HOST`, `AWS_DB_PORT`, `AWS_DB_NAME`, `AWS_DB_USER`, `AWS_DB_PASSWORD` | Build the URL from parts |
| `AWS_REQUIRE_SSL`, `AWS_SSLROOTCERT`, `AWS_DB_SSL_FILE_PATH` | TLS to RDS |
| `SQLITE_DB_PATH` | SQLite fallback file |
| `TIERED_SQLITE_PATH` (`tiered_store.db`), `TIERED_SYNC_INTERVAL_S` (60) | Tiered store L2 file and L2→L3 sync interval |
| `SQL_ECHO` | Log all SQL |

### Backend: gateway, runtime and limits

| Variable | Default | Purpose |
|---|---|---|
| `REDIS_URL` | `redis://redis:6379/0` | Rate limiting and runtimes |
| `GATEWAY_IMAGE` | `flowgate-gateway-runtime:latest` | Runtime image to start per account |
| `GATEWAY_DOCKER_NETWORK` | `flowgate_net` | Docker network for runtimes |
| `CONTROL_PLANE_URL` | `http://backend:8000` | URL runtimes call back to |
| `GATEWAY_RELOAD_TIMEOUT_S` | `5` | Hot-reload call timeout |
| `CIRCUIT_FAILURE_THRESHOLD`, `CIRCUIT_RECOVERY_TIMEOUT` | `5`, `30` | Upstream circuit breaker |
| `MGMT_RATE_LIMIT`, `MGMT_RATE_LIMIT_WINDOW` | `100`, `60` | Per-user limit on management endpoints |
| `MAX_BODY_SIZE` | 10 MiB | Request body cap |
| `CONTROL_LOOP_INTERVAL_SECONDS` | `5` | Mini-cloud loop |
| `AUDIT_LOG_RETENTION_DAYS`, `AUDIT_LOG_PURGE_INTERVAL_HOURS` | – | Audit log retention |
| `ENABLE_DB_LOG_HANDLER` | – | Also write app logs to the DB |

---

## Running tests

```bash
cd backend
pytest tests/ -v                               # whole suite; SQLite, no Postgres/Redis needed
pytest tests/test_e2e_gateway.py -v            # gateway pipeline end-to-end
pytest tests/test_mini_cloud_*.py -v           # mini-cloud
pytest tests/ --cov=app --cov-report=term-missing
```

See `backend/TESTING.md` for markers and fixtures.

```bash
cd frontend
npm run test:ci        # Vitest
npx tsc --noEmit       # type check
```

---

## Key concepts in one page

**Accounts (tenants).** Every non-superuser belongs to exactly one account. APIs, keys, secrets, connectors, environments, custom roles, users and logs are scoped to it. Another account's resources answer 404. → [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md)

**Two data planes.**
- `/gw/{account_slug}/{api_id}/{path}` on the backend: resolve API → lifecycle → target URL → auth → rate limits → secrets → schema → proxy → metering.
- Per-account **gateway runtime** containers serving the routes in `/api/gateway-routes`, hot-reloaded on change, expiring after 48 h.
→ [gateway-data-plane.md](gateway-data-plane.md)

**RBAC.** `require_permission("resource:action")` on every protected route. Platform roles `admin`, `owner`, `developer`, `editor`, `viewer`; accounts can add custom roles. Superusers bypass checks. → [rbac-authorization-guide.md](rbac-authorization-guide.md)

**Mini-cloud.** A simulated control plane (service registry, scheduler, autoscaler, chaos) under `/mini-cloud/*`, requiring `controlplane:read`. → [mini-cloud-platform-contract.md](mini-cloud-platform-contract.md)

---

## Where to make common changes

| Task | Start in |
|---|---|
| New management endpoint | `backend/app/api/…`, following [protecting-endpoints-with-rbac.md](protecting-endpoints-with-rbac.md) |
| New table or column | `backend/app/db/models.py` + a new `alembic/versions/0015_…py` |
| New permission or default role | `backend/app/authorizers/init.py` (seeded on next start) |
| Gateway pipeline step | `backend/app/gateway/router.py` + `pipeline.py` |
| Runtime behaviour | `gateway-runtime/src/` |
| New console page | `frontend/src/pages/`, then `AppRoutes.tsx` and `components/Sidebar.tsx` |
