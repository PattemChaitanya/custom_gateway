# RBAC Authorization Guide

Reference for roles, permissions and how they combine with account isolation.

Code: `backend/app/authorizers/rbac.py` (checks), `backend/app/authorizers/init.py` (defaults), `backend/app/api/authorizers.py` (endpoints), `backend/app/api/tenancy.py` (account rules).

Quick start: [rbac-quickstart.md](rbac-quickstart.md). Writing protected endpoints: [protecting-endpoints-with-rbac.md](protecting-endpoints-with-rbac.md).

---

## Model

```
User ──< user_roles >── Role ── permissions: ["api:read", "api:list", …]
 │                       │
 account_id              account_id   NULL = platform role, set = custom role of that account
```

- A **permission** is a `resource:action` string, e.g. `api:create`.
- A **role** stores a list of permission names (JSON column).
- A user's effective permissions are the union over their roles.
- `users.roles` is a legacy comma-separated copy of the role names, kept in step with `user_roles` and shown in the UI.
- `is_superuser=true` bypasses every check.

Authorization is checked first (permission), then isolation (account). A user with `api:delete` can still only delete their own account's APIs.

---

## Permissions

Seeded at startup as platform permissions:

| Resource | Actions |
|---|---|
| `api` | create, read, update, delete, list |
| `user` | create, read, update, delete, list |
| `key` | create, read, update, delete, list |
| `role` | create, read, update, delete, list, assign |
| `secret` | create, read, update, delete, list |
| `connector` | create, read, update, delete, list |
| `controlplane` | read, write |

`account:create`, `account:read` and `account:delete` are checked by `/api/accounts` but are not given to any role, so in practice those endpoints are superuser-only.

Accounts can create **custom permissions** (`POST /api/authorizers/permissions`, name pattern `^[a-z0-9_-]+:[a-z0-9_*-]+$`) for use in their own custom roles.

## Default roles

| Permission group | admin | owner | developer | editor | viewer |
|---|---|---|---|---|---|
| `api:*` | all | all | create, read, update, list | read, update, list | read, list |
| `user:*` | all | all | – | – | – |
| `key:*` | all | all | create, read, list | read, list | read, list |
| `role:*` (incl. assign) | all | all | – | – | – |
| `secret:*` | all | all | read, list | – | – |
| `connector:*` | all | all | create, read, update, list | – | – |
| `controlplane:read` | ✓ | ✓ | ✓ | – | – |
| `controlplane:write` | ✓ | – | – | – | – |

- `admin`: platform role, given to superusers; only superusers may assign it.
- `owner`: the account root's role. Same powers as admin inside the account, except editing platform roles and writing to the mini-cloud.
- Account owners may assign `owner`, `developer`, `editor`, `viewer` and their account's custom roles.

Adding a permission or role to `init.py` is enough: it is created on the next start.

---

## Platform vs custom roles

| | Platform (`account_id IS NULL`) | Custom (`account_id` set) |
|---|---|---|
| Created by | Seeding, or a superuser | Anyone in the account with `role:create` |
| Visible to | Everyone | That account only (others get 404) |
| Edited / deleted by | Superusers only (others get 403) | That account, with `role:update` / `role:delete` |
| Names | Unique among platform rows | Unique within the account; two accounts can both have `qa` |

**Grant ceiling.** A non-superuser can only put permissions on a custom role that they hold themselves, plus the account's own custom permissions (422 otherwise). Nobody can mint more power than they have.

**Root protection.** The account's root owner (`accounts.owner_user_id`) always keeps the `owner` role. Removing it, demoting, deactivating or deleting the root returns 409.

---

## Endpoints

### Roles and permissions: `/api/authorizers`

| Method | Path | Permission |
|---|---|---|
| POST | `/roles` | `role:create` (+ grant ceiling) |
| GET | `/roles` | `role:list`: platform roles + your account's |
| GET | `/roles/{id}` | `role:read` |
| PUT | `/roles/{id}` | `role:update` |
| DELETE | `/roles/{id}` | `role:delete` |
| POST | `/permissions` | `role:create` |
| GET | `/permissions` | `role:list` |
| GET | `/permissions/{id}` | `role:read` |
| DELETE | `/permissions/{id}` | `role:delete` |

Responses include `account_id` and `scope` (`"platform"` | `"custom"`).

### Who holds which role: `/api/authorizers/users`

| Method | Path | Permission | Body |
|---|---|---|---|
| GET | `/users/{user_id}/roles` | `role:read` | |
| PUT | `/users/{user_id}/roles` | `role:assign` | `{ "role_ids": [..] }`, the complete set |
| POST | `/users/assign-role` | `role:assign` | `{ "user_id": 2, "role_id": 3 }` |
| DELETE | `/users/{user_id}/roles/{role_id}` | `role:assign` | |

The target user must be in your account (404 otherwise).

### Account members: `/api/accounts/{id}/members`

Single-role add/change/remove for the account's users: see [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md#being-added-as-a-member).

### Users: `/user`

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/user/` | `user:list` | Your account's users; all users for a superuser |
| GET | `/user/me` | signed in | Allowed for pending users |
| GET | `/user/{id}` | `user:read` | Same account only |
| POST | `/user/` | `user:create` | The new user joins the creator's account |
| PUT | `/user/{id}` | `user:update` | Only superusers change `is_superuser`; can't deactivate the root |
| DELETE | `/user/{id}` | `user:delete` | Can't delete the root |

`is_superuser` is reported as `false` to non-superusers.

### Platform-wide (superuser only)

`GET /auth/users`, `GET|POST /auth/users/{email}/roles`, `GET /auth/admin-area`, `POST /api/admin/init-rbac`. (`GET /api/admin/rbac-status` only needs a signed-in user.)

---

## Using RBAC in code

```python
from fastapi import Depends
from app.authorizers.rbac import require_permission, require_role, RBACManager

@router.post("/things")
async def create_thing(current_user=Depends(require_permission("api:create"))):
    ...

@router.get("/ops")
async def ops(current_user=Depends(require_role("admin"))):
    ...

# Ad-hoc checks
manager = RBACManager(db)
await manager.user_has_permission(user_id, "api:delete")
await manager.user_has_role(user_id, "owner")
await manager.get_user_permissions(user_id)   # set of names
```

`require_permission` returns the current user (a `SimpleNamespace` that supports both `user.x` and `user.get("x")`), already past the account gate. Always pair it with tenant scoping; see [protecting-endpoints-with-rbac.md](protecting-endpoints-with-rbac.md).

> `get_user_permissions` also adds the legacy `users.roles` names to the set, so a role name can satisfy a permission check with the same string. Don't name permissions after roles.

---

## Frontend

- `hooks/usePermissions.ts`: `hasPermission`, `hasAnyPermission`, `hasAllPermissions`, `hasRole`, `isSuperuser`, from the `/auth/me` profile in `useAuth`.
- `components/PermissionGuard.tsx`: render children only when a permission is held.
- `pages/Authorizers.tsx`: roles (platform and custom), permissions, user-role dialogs.
- `components/AccountMembers.tsx`: members of your account.
- The sidebar shows **Users** and **Accounts** to superusers.

The UI hides what you can't do; the backend still enforces it.

---

## Best practices

- Use `require_permission`, not `require_role`, unless something is truly admin-only.
- Prefer custom roles over editing platform roles; platform roles are shared by every account.
- Keep `GRANT_ADMIN_ON_REGISTER=false` outside local development.
- Treat "superuser" as platform staff only. Account owners never need it.
- Role and member changes are recorded by the audit middleware; review them under **Audit Logs**.
