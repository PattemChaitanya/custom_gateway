# Documentation

Docs for the Gateway Management platform (codename **FlowGate**): a multi-tenant API gateway with a FastAPI control plane, a React console, and per-account Node.js gateway runtimes.

_Last updated: 2026-12-16 (branch `fixes/frontend-issues`, Alembic head `0014_account_roles_owner`)._

## Start here

| Doc | Read it when |
|---|---|
| [onboarding-developer.md](onboarding-developer.md) | You are setting up the project locally for the first time |
| [file-structure.md](file-structure.md) | You need to find where something lives |

## Architecture

| Doc | Covers |
|---|---|
| [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md) | Accounts, root owners, members, the account gate, and how data is isolated |
| [gateway-data-plane.md](gateway-data-plane.md) | The `/gw` proxy pipeline, per-account runtime containers, gateway routes, quotas, request logs |
| [database-refactoring.md](database-refactoring.md) | The database layer: connection fallback, tiered storage, migrations |
| [database-architecture-diagram.md](database-architecture-diagram.md) | Diagrams of the same |
| [mini-cloud-platform-contract.md](mini-cloud-platform-contract.md) | The mini-cloud control plane's guarantees and endpoints |

## Access control

| Doc | Covers |
|---|---|
| [rbac-quickstart.md](rbac-quickstart.md) | Get roles working in five minutes |
| [rbac-authorization-guide.md](rbac-authorization-guide.md) | Full reference: permissions, platform vs custom roles, endpoints |
| [protecting-endpoints-with-rbac.md](protecting-endpoints-with-rbac.md) | How to write a new endpoint that is both permission-checked and tenant-scoped |

## Elsewhere in the repo

- `README.md` (root): project overview
- `backend/README.md`, `backend/TESTING.md`: backend specifics and the test guide
- `backend/app/db/README.md`, `backend/app/db/FALLBACK_GUIDE.md`: database module internals
- `backend/SSH_TUNNEL_SETUP.md`, `backend/TUNNEL_QUICKSTART.md`: reaching a private RDS through an SSH tunnel
- `version.md`: the V1 / V2 / V3 product roadmap
