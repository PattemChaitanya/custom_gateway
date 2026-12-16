# Gateway Data Plane

Traffic reaches upstream services through one of two data planes:

1. **The `/gw` proxy inside the backend**, driven by the APIs you define under `/apis` (deployments, auth policies, rate limits, schemas, backend pools).
2. **Per-account gateway runtime containers** (`gateway-runtime/`), driven by the route table under `/api/gateway-routes`.

Both are tenant-isolated: see [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md).

---

## 1. The `/gw` proxy (FastAPI)

Code: `backend/app/gateway/` (`router.py`, `pipeline.py`, `resolver.py`, `proxy.py`, `secret_injector.py`, `metering.py`).

### URLs

```
/gw/{account_slug}/{api_id}/{path}?env=<slug>&version=<v>     ← preferred
/gw/{api_id}/{path}?env=<slug>&version=<v>                    ← legacy
```

All methods (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS) are handled. A purely numeric `account_slug` is treated as the legacy form and answers the same 404 as a missing API. The gateway router is registered **after** every management router so it never shadows them.

### Pipeline

| Step | What happens | Failure |
|---|---|---|
| 0 | Daily quota of the account (scoped route) | 429 |
| 1 | Resolve the API, scoped to the account | 404 |
| 1a | Legacy route: look up the API's owning account; it must be `active`, and its quota applies | 404 / 429 |
| 1b | `?version=` must match the API's version (`v1` == `1`) | 400 |
| 2 | Lifecycle: `draft` → 503, `deprecated` → 410 | 503 / 410 |
| 3 | Target URL, first match wins: mini-cloud service (`config.service_name`) → backend pool → environment deployment `target_url_override` (`?env=`) → `config.target_url` | 400 if none; 404 if the env is not deployed |
| 4 | Auth policy: `open`/`none`, `apiKey` (`X-API-Key` or a custom header; optionally only keys of the deployed environment), `jwt`/`bearer` (policy secret or `JWT_SECRET`, optional issuer/audience), `oauth2` (RFC 7662 introspection) | 401 |
| 4b | Per-key rpm from the key's metadata (`rate_limit_rpm`) | 429 |
| 5 | API rate limit: per IP, per key or global; fixed window, sliding window or token bucket (Redis, in-memory fallback) | 429 |
| 5b | Per-API body size cap (global default `MAX_BODY_SIZE`, 10 MiB) | 413 |
| 6 | Connector secrets: `${secret:<name>}` placeholders resolved and injected | |
| 7 | JSON Schema validation of POST/PUT/PATCH bodies | 422 |
| 8 | Proxy via a shared, pooled `httpx.AsyncClient`; hop-by-hop headers stripped | 502 / 504 |
| 9 | Record a `gateway_request` metric (account, API, status, latency) | |

A backend-pool slot chosen in step 3 is released however the request ends.

Response headers added: `X-Gateway-Latency-Ms`, `X-Gateway-Url-Source` (`mini-cloud` | `pool` | `static`), `X-Gateway-Env`, `X-Gateway-Account`, `X-Gateway-Api-Version`, plus `X-Request-ID` from the middleware.

### Circuit breakers

Each upstream `target_url` has a breaker: **closed** → after `CIRCUIT_FAILURE_THRESHOLD` (5) consecutive failures **open** (immediate 503) → after `CIRCUIT_RECOVERY_TIMEOUT` (30 s) **half-open** (one probe). States are reported in `GET /health` under `circuit_breakers`.

### Quotas

`metering.py`: free 10 000 requests/day, pro 100 000, enterprise unlimited. The window resets at UTC midnight. `GET /api/accounts/{id}/usage` reports usage; the Dashboard shows it as a quota card.

### Managing what `/gw` serves

| Path | Purpose |
|---|---|
| `/apis` (`?q=` search) | API CRUD. `q` words must all match: name (contains), version (prefix), status, or route method. Backed by the `apis.methods` column (migration 0013) |
| `/apis/{id}/deployments`, `/apis/{id}/status` | Deploy to environments, change lifecycle |
| `/apis/{id}/auth-policies` | Auth policy per API |
| `/apis/{id}/rate-limits` | Limits and algorithm |
| `/apis/{id}/schemas` | JSON Schemas |
| `/apis/{id}/backend-pools` | Load-balanced pools (round robin, least connections, weighted) with health checks (PostgreSQL mode only) |
| `/api/keys`, `/api/keys/environments` | API keys and environments |
| `/api/secrets`, `/api/connectors` | Secrets and connectors used in step 6 |

All are account-scoped and permission-checked (`api:*`, `key:*`, `secret:*`, `connector:*`) and limited by `management_rate_limit` (`MGMT_RATE_LIMIT`).

---

## 2. Per-account gateway runtimes

Code: `backend/app/gateway/instance_manager.py`, `expiry_scheduler.py`, `reload.py`, `backend/app/api/{instances,gateway_routes,internal,request_logs}.py`, and `gateway-runtime/src/`.

### Lifecycle

```
POST /api/accounts (superuser)
  └─ provision_instance(account_id)
       1. pick a free port in 5000–5999
       2. docker run $GATEWAY_IMAGE on $GATEWAY_DOCKER_NETWORK
          env: ACCOUNT_ID, ACCOUNT_SECRET, CONTROL_PLANE_URL, REDIS_URL, GATEWAY_PORT, SQLITE_PATH
       3. poll GET /internal/health until 200 (max 30 s)
       4. write Instance row: status=running, expires_at = now + 48h
       5. on failure: stop + remove the container, delete the row → 503 to the caller
```

`instances.status`: `provisioning` | `running` | `stopped` | `expired` | `error`.

**Expiry.** Every instance lives 48 hours. An APScheduler job runs every 5 minutes, stops and removes containers past `expires_at` and marks them `expired`. The runtime also shuts itself down at 48 h. `GET /api/instances/{account_id}` returns status, `gateway_url` and `expires_in_seconds` for the Dashboard countdown (read through the tiered store).

> Accounts created through **sign-up** (`create_account`) do not get a container automatically; only `POST /api/accounts` provisions one. Provisioning needs Docker access (the backend container mounts `/var/run/docker.sock`).

### Inside the runtime

```
boot:    GET {CONTROL_PLANE_URL}/internal/config/{ACCOUNT_ID}   (X-Account-Secret)
         → routes + API key hashes; cached in SQLite (L2) for restarts without the control plane
per route:  sanitize → auth (API key) → rateLimit → validate (Ajv) → proxy
logs:    buffered and sent in batches to POST /internal/logs  (X-Account-Secret, X-Account-Id)
reload:  POST /internal/reload rebuilds the Express router in place
```

Rate limiting in the runtime is a Redis sorted-set sliding window keyed `ratelimit:{account_id}:{key_hash}`, default 100 requests/min, overridden by the key's `rate_limit_rpm`.

### Route table: `/api/gateway-routes`

| Method | Path | |
|---|---|---|
| POST | `/api/gateway-routes` | `path` (Express style, e.g. `/users/:id`), `method` (`GET`…`DELETE` or `ANY`), `target_url`, `auth_required`, `validation_schema`, `active` |
| GET | `/api/gateway-routes` | Your account's routes |
| GET / PUT / DELETE | `/api/gateway-routes/{id}` | |
| PATCH | `/api/gateway-routes/{id}/toggle` | Flip `active` |

Every change fires `POST {gateway_url}/internal/reload` in the background. A failed reload is logged, never returned as an error.

### Internal endpoints (runtime → control plane)

Not for users. Authenticated by the per-instance `X-Account-Secret`.

| Method | Path | |
|---|---|---|
| GET | `/internal/config/{account_id}` | Active routes and API key hashes |
| POST | `/internal/logs` | Batch of request log rows |

### Request logs and the Metrics page

`request_logs` (migration 0011) is range-partitioned on PostgreSQL, a plain table elsewhere.

| Method | Path | |
|---|---|---|
| GET | `/api/request-logs?hours=24&limit=500` | Raw rows (max 168 h, 5000 rows). Superusers may pass `account_id` |
| GET | `/api/request-logs/summary` | Hourly request counts, status breakdown (2xx/4xx/5xx), five slowest routes |

The console's **Metrics** page charts these.

---

## Global middleware (all requests)

Registered in `main.py`, outermost first: CORS → authorization → audit → global rate limit (1000/60 s) → metrics → validation (10 MiB body, JSON depth, header sanitising) → request ID → request logging (header redaction).
