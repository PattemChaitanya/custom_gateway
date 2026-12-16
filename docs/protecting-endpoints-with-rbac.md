# Protecting Endpoints

Every management endpoint needs two checks:

1. **Authorization**: does the caller hold the permission? → `require_permission("resource:action")`
2. **Isolation**: does the row belong to the caller's account? → `tenant_filter` / `ensure_same_account`

Skipping the second one is the classic bug: a `developer` in account A must not read account B's data just because they hold `api:read`.

References: [rbac-authorization-guide.md](rbac-authorization-guide.md), [multi-tenancy-and-accounts.md](multi-tenancy-and-accounts.md).

---

## The building blocks

```python
from fastapi import Depends, HTTPException
from app.authorizers.rbac import require_permission, require_role, RBACManager
from app.api.auth.auth_dependency import get_current_user
from app.api.tenancy import (
    tenant_filter,          # account id to filter by; None only for superusers
    ensure_same_account,    # 404 unless same account (or superuser)
    ensure_environment_usable,
    require_superuser,      # 403 unless superuser
    ensure_not_root,        # 409 if the target is the account's root owner
)
from app.rate_limiter.dependencies import management_rate_limit
```

| Dependency | Gives you |
|---|---|
| `Depends(get_current_user)` | Signed-in user, already through the **account gate** (pending users get 403 outside `/auth/*` and `/user/me`) |
| `Depends(require_permission("x:y"))` | The same, plus the permission check (superusers bypass) |
| `Depends(require_role("admin"))` | Role check; use sparingly |
| `Depends(management_rate_limit)` | Per-user rate limit for management routers |

The user object supports both `user.account_id` and `user.get("account_id")`.

---

## Worked example: a tenant-owned resource

Model, with an owning account:

```python
class Widget(Base):
    __tablename__ = "widgets"
    id = Column(Integer, primary_key=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    name = Column(String, nullable=False)
```

Router:

```python
router = APIRouter(prefix="/api/widgets", tags=["Widgets"],
                   dependencies=[Depends(management_rate_limit)])


async def _get_widget_or_404(db, widget_id: int, actor) -> Widget:
    widget = await db.get(Widget, widget_id)
    if widget is None:
        raise HTTPException(404, "Widget not found")
    ensure_same_account(actor, widget.account_id, "Widget")   # other account → 404
    return widget


@router.post("", status_code=201)
async def create_widget(body: WidgetIn, db: AsyncSession = Depends(get_db),
                        user=Depends(require_permission("widget:create"))):
    widget = Widget(name=body.name, account_id=tenant_filter(user))
    db.add(widget)
    await db.commit()
    await db.refresh(widget)
    return widget


@router.get("")
async def list_widgets(db: AsyncSession = Depends(get_db),
                       user=Depends(require_permission("widget:list"))):
    q = select(Widget).order_by(Widget.id)
    acct = tenant_filter(user)
    if acct is not None:              # None = superuser: see everything
        q = q.where(Widget.account_id == acct)
    return (await db.execute(q)).scalars().all()


@router.delete("/{widget_id}", status_code=204)
async def delete_widget(widget_id: int, db: AsyncSession = Depends(get_db),
                        user=Depends(require_permission("widget:delete"))):
    widget = await _get_widget_or_404(db, widget_id, user)
    await db.delete(widget)
    await db.commit()
```

Then:

1. register the router in `app/main.py`, **before** `gateway_router`;
2. add `widget:*` to `default_permissions` and the right roles in `app/authorizers/init.py` (seeded on next start);
3. write an Alembic migration (`0015_…`) creating the table, backfilling `account_id` if needed;
4. add tests: same-account success, other-account 404, missing permission 403, pending user 403.

For APIs specifically, use the existing helper `app/api/apis/_helpers.get_api_or_404(db, api_id, account_id)`.

---

## Rules of thumb

**Answer 404, not 403, for another account's rows.** A 403 confirms the row exists. `ensure_same_account` does this for you.

**Never trust `account_id` from the request body.** Take it from `tenant_filter(user)`. Only superuser-only endpoints may accept an explicit account id.

**Never treat "no account" as "no filter" unless the caller is a superuser.** `tenant_filter` raises for a pending user; don't replace it with `getattr(user, "account_id", None)` in new code.

**Platform-wide actions are superuser-only.** Use `require_superuser(user, "Doing X")`. Example: listing users across accounts, changing an account's plan.

**Protect the root owner.** Before demoting, deactivating, removing or deleting a user, call `await ensure_not_root(db, user, "remove them from the account")`.

**Prefer permissions to roles.** `require_permission("api:delete")` keeps working when an account invents a custom role; `require_role("admin")` does not.

**Shared reference data.** Some tables use `account_id IS NULL` for rows shared by everyone (environments, platform roles). Filter with `(Model.account_id.is_(None)) | (Model.account_id == acct)` and only let superusers edit the shared rows. See `tenancy.scope_clause` and `ensure_environment_usable`.

**Unauthenticated machine endpoints** (like `/internal/*` for gateway runtimes) don't use user auth at all: verify a per-instance secret (`X-Account-Secret`) and scope by that instance's account.

---

## Testing

```python
async def test_other_account_gets_404(client, token_account_a, widget_of_account_b):
    r = await client.get(f"/api/widgets/{widget_of_account_b.id}",
                         headers={"Authorization": f"Bearer {token_account_a}"})
    assert r.status_code == 404


async def test_pending_user_blocked(client, token_pending):
    r = await client.get("/api/widgets", headers={"Authorization": f"Bearer {token_pending}"})
    assert r.status_code == 403
```

`backend/tests/test_authorization.py` and `test_rbac.py` show the fixtures in use.
