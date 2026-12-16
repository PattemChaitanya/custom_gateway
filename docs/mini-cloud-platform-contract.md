# Mini-Cloud Platform Contract (v1)

The mini-cloud is an in-process simulation of a cloud control plane (service discovery, job scheduling, autoscaling, chaos) that the `/gw` gateway can route through. Code: `backend/app/control_plane/`, endpoints in `backend/app/api/mini_cloud.py` under `/mini-cloud`. The typed version of this contract is served at `GET /mini-cloud/contract`.

The mini-cloud is **platform-wide, not per account**: one registry and scheduler for the whole backend process. Per-account isolation applies to APIs and gateway runtimes, not here.

## Access

| | Permission | Held by |
|---|---|---|
| Every `/mini-cloud` endpoint | `controlplane:read` | admin, owner, developer |
| Any endpoint that changes state | `controlplane:write` | admin (superusers bypass) |

Console page: **Mini-Cloud** (`/mini-cloud`).

## Guarantees

- **Registration**: instances are registered with metadata and a routing weight.
- **Discovery health**: heartbeats keep an instance alive; TTL expiry removes stale instances.
- **Routing**: only healthy, non-expired instances receive traffic.
- **Gateway integration**: an API with `config.service_name` (or linked via `link-api`) gets its target from the registry; this is the first choice in the `/gw` target resolution order ([gateway-data-plane.md](gateway-data-plane.md)).
- **Policies**: routing, scheduler and autoscaler settings live in `backend/config/policies.v1.json` and hot-reload without a restart.
- **Observability**: request IDs, structured logs and RED metrics.
- **Scaling simulation**: the autoscaler evaluates queue depth and p95 latency with cooldown and hysteresis.
- **Durability**: state is snapshotted to `backend/data/control_plane_state.json` on shutdown and restored on startup.

## Invariants

- An expired instance never receives traffic.
- An unhealthy instance never receives traffic.
- The scheduler retries with backoff and sends exhausted jobs to the DLQ.
- A crashed worker's job can be leased again after its lease expires.
- The autoscaler never breaches min/max replicas.
- The autoscaler ignores contradictory short spikes during cooldown.

## SLO-style checks (simulation tests)

- Routing availability for healthy services ≥ 99 % in failure-injection runs.
- Route error ratio for healthy services ≤ 1 % under the normal traffic profile.

Covered by `backend/tests/test_mini_cloud_*.py`.

## Routing strategies

- `round_robin`: cycles across routable instances.
- `weighted`: probabilistic by weight.
- `weighted_round_robin`: deterministic weighted rotation.

## Endpoints (`/mini-cloud`)

| Area | Read (`controlplane:read`) | Write (`controlplane:write`) |
|---|---|---|
| Contract | `GET /contract` | |
| Policies | `GET /policies` | `POST /policies/validate`, `PUT /policies` |
| Registry | `GET /services/{service}/instances`, `GET /services/{service}/resolve` | `POST /services/{service}/instances`, `POST …/instances/{id}/heartbeat`, `POST …/instances/{id}/health-status`, `POST /services/{service}/route` |
| Gateway link | | `POST /services/{service}/link-api/{api_id}`, `DELETE /services/{service}/link-api/{api_id}` |
| Scheduler | `GET /scheduler/dlq` | `POST /scheduler/jobs`, `POST /scheduler/jobs/lease`, `POST /scheduler/jobs/{id}/ack`, `POST /scheduler/jobs/{id}/fail` |
| Autoscaler | | `POST /autoscaler/evaluate` |
| Chaos | | `POST /failures/stale-heartbeat/{service}/{instance_id}`, `POST /failures/worker-crash/{job_id}`, `POST /failures/slow-downstream`, `POST /failures/burst-traffic` |
| Control loop | `GET /control-loop/status` | `POST /control-loop/tick`, `POST /control-loop/snapshot`, `POST /control-loop/restore` |
| Tests | | `POST /reset` |

The control loop also runs on its own every `CONTROL_LOOP_INTERVAL_SECONDS` (default 5).

## Trade-offs

- Contract-first design cost a little time up front but avoided repeated redesigns.
- Extra control-plane state (registry, scheduler, scaler) adds complexity but makes failure behaviour testable.
- Coupling discovery and routing tightly makes end-to-end failover tests simple, at the cost of a single-process design: the mini-cloud does not scale across backend replicas.
