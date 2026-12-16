# Multi-Tenancy and Accounts

The platform follows the AWS API Gateway model: every resource belongs to an **account**, and accounts cannot see each other. This page explains who can do what, how users join accounts, and how isolation is enforced in code.

Code: `backend/app/api/tenancy.py`, `backend/app/api/accounts.py`, `backend/app/api/auth/auth_dependency.py`, `backend/app/api/auth/auth_service.py`.

---

## The three kinds of user

| Kind | `is_superuser` | `account_id` | Sees |
|---|---|---|---|
| **Platform superuser** | `true` | usually `NULL` | Everything, across all accounts. Bypasses RBAC. |
| **Account member** | `false` | set | Only their own account's resources, limited by their roles. |
| **Pending user** | `false` | `NULL` | Nothing. Only `/auth/*` and `/user/me` work. Everything else returns 403. |

One member of each account is its **root owner** (`accounts.owner_user_id`): the user who created it. The root holds the `owner` role for the account's whole life and cannot be demoted, deactivated, removed or deleted, not even by themselves (409).

---

## How users get into an account

### Sign-up (`POST /auth/register`)

```json
{ "email": "jane@acme.io", "password": "…", "create_account": true, "account_name": "Acme" }
```

| Situation | Result |
|---|---|
| First user ever registered | Platform superuser with role `admin`. If `create_account` is set, an account is also created for them. |
| `GRANT_ADMIN_ON_REGISTER=true` (dev only) | Every new user is a superuser. Never use in production. |
| `create_account: true` | New account; slug derived from the email's local part (`jane`, `jane-2`, …; must start with a letter). User becomes root owner with role `owner`. |
| `create_account: false` (default) | User is **pending** until an account owner adds them. |

The response includes `role`, `is_first_user`, `account_slug` and `pending_invite`. The console's Register page shows this as the checkbox *"Do you want to be the root user of your own account?"*. `GET /auth/email-available?email=…` lets the form flag a taken email as it is typed.

Choosing "root of my own account" makes you the owner of **that account only**. It never makes you a platform superuser: self-service superusers would defeat isolation.

### Being added as a member

An account owner (anyone with `role:assign` in the account) adds a user who has already signed up and is pending:

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/accounts/{id}/members` | `user:list` | Root listed first, flagged `is_root` |
| POST | `/api/accounts/{id}/members` | `role:assign` | Body `{ "email": "…", "role": "developer" }`. 404 if no such user; 409 if they are a superuser, already in another account, or already a member |
| PATCH | `/api/accounts/{id}/members/{user_id}` | `role:assign` | Body `{ "role": "editor" }`. 409 for the root |
| DELETE | `/api/accounts/{id}/members/{user_id}` | `role:assign` | User becomes pending again (role reset to `viewer`). Their sign-in stays. 409 for the root, 400 for yourself |

Assignable roles: the platform roles `owner`, `developer`, `editor`, `viewer`, or any **custom role of this account**. Only a superuser can hand out `admin`.

In the console this is **Account → Members** (`components/AccountMembers.tsx`). A pending user who signs in sees an explanation screen from `ProtectedRoute.tsx` instead of the app.

---

## Account endpoints

| Method | Path | Who |
|---|---|---|
| POST | `/api/accounts` | Superuser (`account:create`). Also creates a default API key and provisions the account's gateway runtime container; returns `gateway_url`, the plain-text `api_key` (shown once) and `expires_at` |
| GET | `/api/accounts` | Superuser |
| GET | `/api/accounts/{id}` | Superuser or a member of that account |
| PUT | `/api/accounts/{id}` | Members may change `name`; only superusers change `plan` and `status` |
| GET | `/api/accounts/{id}/usage` | Superuser or member: `daily_quota`, `used_today`, `remaining`, `quota_resets_at` |
| DELETE | `/api/accounts/{id}` | Superuser. Cascades to the account's APIs, keys, secrets, environments, connectors, routes, custom roles |

Fields: `slug` (`^[a-z][a-z0-9-]*$`, max 63), `name`, `plan` (`free` | `pro` | `enterprise`), `status` (`active` | `suspended` | `deleted`), `owner_user_id`.

Plans set the daily gateway quota: free 10 000, pro 100 000, enterprise unlimited. See [gateway-data-plane.md](gateway-data-plane.md#quotas).

---

## How isolation is enforced

### 1. The gate: `get_current_user`

`auth_dependency._enforce_account_membership` runs on every authenticated request:

- deactivated user → 403 *"This user has been deactivated"*;
- superuser, or user with an `account_id` → allowed;
- otherwise only paths starting with `/auth/` or `/user/me` are allowed; everything else → 403 with the "not a member of any account yet" message.

This matters because tenant filters treat "no account" as "no filter" for superusers. Without the gate a pending user would see every account's data.

### 2. Query scoping: `tenancy.py`

| Helper | Use |
|---|---|
| `tenant_filter(user)` | Account id to filter queries by; `None` only for superusers. Raises 403 for a pending user (defence in depth). |
| `ensure_same_account(actor, target_account_id, noun)` | **404** unless the actor is a superuser or in the same account. Use 404, never 403, so other accounts' resources don't leak. |
| `ensure_environment_usable(session, account_id, env_id)` | An account may use the shared environments (`account_id IS NULL`) and its own. |
| `scope_clause(model, actor)` | For roles/permissions: platform rows plus the caller's account's custom rows. |
| `require_superuser(user, what)` | 403 for anything platform-wide. |
| `is_account_root` / `ensure_not_root` | Protect the root owner. |
| `set_roles` / `set_single_role` | Replace a user's roles, keeping `user_roles` and the legacy `users.roles` column in step. |
| `unique_account_slug(session, seed)` | Free slug from an email or name. |

### 3. What is scoped

| Resource | Column | Behaviour for members |
|---|---|---|
| APIs and their deployments, auth policies, rate limits, schemas, backend pools | `apis.account_id` (CASCADE) | `get_api_or_404(db, api_id, account_id)` everywhere |
| API keys | `api_keys.account_id` | `APIKeyManager(db, account_id=…)`; gateway API-key checks only accept the API's own account's keys |
| Secrets | `secrets.account_id`, unique `(account_id, name)` | `SecretsManager(db, account_id)` |
| Environments | `environments.account_id`, unique `(account_id, slug)` | `NULL` rows are shared defaults (Production, Staging, Testing, Development) |
| Connectors | `connectors.account_id` (migration 0012) | Pre-0012 connectors with no API stay superuser-only |
| Users | `users.account_id` (SET NULL) | `/user` lists only your account; superuser flag hidden from non-superusers |
| Roles and permissions | `roles.account_id`, `permissions.account_id` (migration 0014) | Platform rows visible to all, custom rows only to their account |
| Audit logs, metrics | `account_id` (SET NULL) | Filtered unless superuser |
| Gateway routes, instances, request logs | `account_id` | Own account only |

The legacy `/auth/users*` endpoints span every account and are superuser-only. Account owners use the members endpoints above instead.

---

## Gateway routing per account

- Preferred: `/gw/{account_slug}/{api_id}/{path}`. The account must exist and be `active`; the API must belong to it; otherwise 404. Adds `X-Gateway-Account`.
- Legacy: `/gw/{api_id}/{path}`. Still enforces the owning account: a suspended account's APIs answer 404, and requests count against its quota.
- Each account can also have its own runtime container (`/api/instances/{account_id}`), which expires 48 h after creation.

Full details: [gateway-data-plane.md](gateway-data-plane.md).

---

## Writing new tenant-aware code

Every new resource that belongs to a tenant must:

1. have an `account_id` column with a foreign key to `accounts.id` (`CASCADE` for owned data, `SET NULL` for history);
2. set `account_id = tenant_filter(current_user)` on create;
3. filter every list by it, and resolve single rows with `ensure_same_account(...)` → 404;
4. come with an Alembic migration that backfills existing rows.

See [protecting-endpoints-with-rbac.md](protecting-endpoints-with-rbac.md) for a worked example.
