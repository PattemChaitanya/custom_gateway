# RBAC Quick Start

Roles and permissions in five minutes. Full reference: [rbac-authorization-guide.md](rbac-authorization-guide.md). How accounts fit in: [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md).

## 1. Start the backend

```powershell
cd backend
alembic upgrade head
uvicorn app.main:app --reload
```

The default permissions and roles are **seeded automatically on every start** (idempotent; only missing rows are added). `python scripts\seed_rbac.py` and `POST /api/admin/init-rbac` still exist if you want to seed by hand.

## 2. Create the platform superuser

The first user ever registered becomes a superuser with the `admin` role.

```powershell
curl -X POST http://localhost:8000/auth/register `
  -H "Content-Type: application/json" `
  -d '{"email": "admin@example.com", "password": "SecurePassword123"}'
```

## 3. Create an account owner and a member

```powershell
# Root owner of a new account "jane" (role: owner)
curl -X POST http://localhost:8000/auth/register -H "Content-Type: application/json" `
  -d '{"email": "jane@acme.io", "password": "Password123", "create_account": true, "account_name": "Acme"}'

# A pending user (no account yet)
curl -X POST http://localhost:8000/auth/register -H "Content-Type: application/json" `
  -d '{"email": "bob@acme.io", "password": "Password123"}'
```

Sign in as Jane and add Bob to her account:

```powershell
curl -X POST http://localhost:8000/auth/login -H "Content-Type: application/json" `
  -d '{"email": "jane@acme.io", "password": "Password123"}'
# copy access_token; find Jane's account_id with GET /auth/me

curl -X POST http://localhost:8000/api/accounts/<account_id>/members `
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" `
  -d '{"email": "bob@acme.io", "role": "developer"}'
```

Until he is added, Bob gets 403 on everything except `/auth/*` and `/user/me`.

## 4. Check who you are

```powershell
curl http://localhost:8000/auth/me -H "Authorization: Bearer <token>"
```

Returns `id`, `email`, `is_superuser`, `account_id`, `roles`, `permissions`.

## Default roles

| Role | Scope | Can |
|---|---|---|
| `admin` | Platform | Everything, including `controlplane:write`. Only a superuser can grant it |
| `owner` | Account root | Everything inside its account: APIs, users, keys, roles (custom ones), secrets, connectors; reads the mini-cloud |
| `developer` | Account | Create/edit APIs, keys and connectors; read secrets; read the mini-cloud. No deletes |
| `editor` | Account | Read and update APIs; read keys |
| `viewer` | Account | Read APIs and keys |

Superusers bypass all permission checks.

## Common tasks

```http
# Custom role for your account (can only include permissions you hold yourself)
POST /api/authorizers/roles
{ "name": "qa", "description": "QA team", "permissions": ["api:read", "api:list", "key:read"] }

# Set a user's complete role list
PUT /api/authorizers/users/{user_id}/roles
{ "role_ids": [3, 7] }

# Change a member's single role
PATCH /api/accounts/{account_id}/members/{user_id}
{ "role": "editor" }
```

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| 403 *"not a member of any account yet"* | User signed up without an account. An owner adds them via Members, or they sign up again with a different email and tick "root user of your own account" |
| 403 *"Forbidden: 'x:y' permission required"* | Their roles lack it. Check `GET /auth/me` |
| 403 *"Platform roles are shared by every account…"* | Only superusers edit platform roles; create a custom role instead |
| 422 *"You can't grant permissions you don't have"* | A custom role can only contain permissions its creator holds, plus the account's custom permissions |
| 409 *"… is the root owner of this account"* | The root owner can't be demoted, removed, deactivated or deleted |
| 404 on something that exists | It belongs to another account; isolation reports it as not found |
| No roles exist at all | Check the startup log for "Failed to initialize RBAC roles"; run `POST /api/admin/init-rbac` as superuser |
