"""Account (tenant) management router.

Provides CRUD for the top-level Account entity.  Only superusers can create
or delete accounts; account members can read and update their own account.

Endpoints
---------
POST   /api/accounts          — create a new account  [superuser]
GET    /api/accounts          — list all accounts      [superuser]
GET    /api/accounts/{id}     — get account by id      [superuser | own account]
PUT    /api/accounts/{id}     — update account         [superuser | own account]
DELETE /api/accounts/{id}     — delete account         [superuser]
"""

from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth.auth_dependency import get_current_user
from app.authorizers.rbac import require_permission
from app.db.connector import get_db
from app.db.models import Account
from app.gateway.metering import PLAN_QUOTAS, get_daily_count, next_midnight_utc
from app.gateway.instance_manager import provision_instance, ProvisionResult
from app.rate_limiter.dependencies import management_rate_limit
from app.security.api_keys import APIKeyManager


def _assert_account_access(current_user: dict, account_id: int) -> None:
    """Raise 403 unless caller is superuser or owns this account."""
    if current_user.get("is_superuser"):
        return
    if current_user.get("account_id") == account_id:
        return
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")

router = APIRouter(
    prefix="/api/accounts",
    tags=["Accounts"],
    dependencies=[Depends(management_rate_limit)],
)


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class AccountCreate(BaseModel):
    # Must start with a letter so numeric-only slugs (e.g. "123") are rejected.
    # This keeps gateway routing unambiguous: /gw/{account_slug}/{api_id}/...
    # where account_slug always starts with a-z and api_id is always an integer.
    slug: str = Field(..., min_length=1, max_length=63, pattern=r'^[a-z][a-z0-9\-]*$')
    name: str = Field(..., min_length=1, max_length=255)
    plan: str = Field(default="free", pattern=r'^(free|pro|enterprise)$')


class AccountUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    plan: Optional[str] = Field(None, pattern=r'^(free|pro|enterprise)$')
    status: Optional[str] = Field(None, pattern=r'^(active|suspended|deleted)$')


class AccountResponse(BaseModel):
    id: int
    slug: str
    name: str
    plan: str
    status: str
    owner_user_id: Optional[int] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

    model_config = {"from_attributes": True}


class AccountProvisionResponse(BaseModel):
    """Returned only on account creation — includes the one-time gateway credentials."""
    id: int
    slug: str
    name: str
    plan: str
    status: str
    gateway_url: str
    api_key: str           # plain-text key — only shown once
    expires_at: str        # ISO8601 — instance 48h TTL
    created_at: Optional[str] = None

    model_config = {"from_attributes": True}


class UsageResponse(BaseModel):
    account_id: int
    slug: str
    plan: str
    # None for unlimited (enterprise)
    daily_quota: Optional[int]
    used_today: int
    # None for unlimited plans
    remaining: Optional[int]
    quota_resets_at: str


def _to_response(account: Account) -> AccountResponse:
    return AccountResponse(
        id=account.id,
        slug=account.slug,
        name=account.name,
        plan=account.plan,
        status=account.status,
        owner_user_id=getattr(account, "owner_user_id", None),
        created_at=account.created_at.isoformat() if account.created_at else None,
        updated_at=account.updated_at.isoformat() if account.updated_at else None,
    )


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.post(
    "",
    response_model=AccountProvisionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new account (tenant) and provision its gateway instance",
)
async def create_account(
    body: AccountCreate,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_permission("account:create")),
):
    # Reject duplicate slugs
    existing = await db.execute(select(Account).where(Account.slug == body.slug))
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Account with slug '{body.slug}' already exists.",
        )

    # Create account row
    account = Account(slug=body.slug, name=body.name, plan=body.plan)
    db.add(account)
    await db.commit()
    await db.refresh(account)

    # Generate the first API key for this account
    key_manager = APIKeyManager(db, account_id=account.id)
    key_data = await key_manager.create_api_key(
        label="default",
        scopes="gateway:request",
        metadata={"rate_limit_rpm": 100},
    )
    await db.commit()

    # Provision per-account Docker gateway instance
    try:
        result: ProvisionResult = await provision_instance(account.id, db)
    except Exception as exc:
        # Provisioning failed — account row stays but we surface the error
        # (admin can retry provisioning; account data is not lost)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Account created but gateway provisioning failed: {exc}",
        )

    return AccountProvisionResponse(
        id=account.id,
        slug=account.slug,
        name=account.name,
        plan=account.plan,
        status=account.status,
        gateway_url=result.gateway_url,
        api_key=key_data["key"],  # plain-text, only shown once
        expires_at=result.expires_at.isoformat(),
        created_at=account.created_at.isoformat() if account.created_at else None,
    )


@router.get(
    "",
    response_model=List[AccountResponse],
    summary="List all accounts",
)
async def list_accounts(
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_permission("account:read")),
):
    result = await db.execute(select(Account).order_by(Account.id))
    return [_to_response(a) for a in result.scalars().all()]


@router.get(
    "/{account_id}",
    response_model=AccountResponse,
    summary="Get account by id",
)
async def get_account(
    account_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: dict = Depends(get_current_user),
):
    _assert_account_access(current_user, account_id)
    account = await db.get(Account, account_id)
    if not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")
    return _to_response(account)


@router.put(
    "/{account_id}",
    response_model=AccountResponse,
    summary="Update account name, plan, or status",
)
async def update_account(
    account_id: int,
    body: AccountUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: dict = Depends(get_current_user),
):
    _assert_account_access(current_user, account_id)
    account = await db.get(Account, account_id)
    if not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")
    if body.name is not None:
        account.name = body.name
    # Only superusers can change plan/status
    if current_user.get("is_superuser"):
        if body.plan is not None:
            account.plan = body.plan
        if body.status is not None:
            account.status = body.status
    await db.commit()
    await db.refresh(account)
    return _to_response(account)


@router.get(
    "/{account_id}/usage",
    response_model=UsageResponse,
    summary="Get today's gateway request usage for an account",
)
async def get_account_usage(
    account_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: dict = Depends(get_current_user),
):
    _assert_account_access(current_user, account_id)
    account = await db.get(Account, account_id)
    if not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")

    quota = PLAN_QUOTAS.get(account.plan, PLAN_QUOTAS["free"])
    count = await get_daily_count(db, account_id)
    remaining = max(0, quota - count) if quota > 0 else None

    return UsageResponse(
        account_id=account.id,
        slug=account.slug,
        plan=account.plan,
        daily_quota=quota if quota > 0 else None,
        used_today=count,
        remaining=remaining,
        quota_resets_at=next_midnight_utc().isoformat(),
    )


@router.delete(
    "/{account_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an account and all its resources (CASCADE)",
)
async def delete_account(
    account_id: int,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_permission("account:delete")),
):
    account = await db.get(Account, account_id)
    if not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")
    await db.delete(account)
    await db.commit()


# ---------------------------------------------------------------------------
# Members: an account's root (owner) adds and removes users
# ---------------------------------------------------------------------------

class MemberAdd(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    role: str = Field(default="developer")


class MemberUpdate(BaseModel):
    role: str


class MemberResponse(BaseModel):
    id: int
    email: str
    role: Optional[str] = None          # first role, for the single-role picker
    roles: List[str] = []
    is_active: bool = True
    is_root: bool = False               # created the account; can't be removed


def _member(u, owner_id: Optional[int]) -> MemberResponse:
    from app.api.tenancy import role_names
    names = role_names(u)
    return MemberResponse(
        id=u.id, email=u.email, role=names[0] if names else None, roles=names,
        is_active=bool(u.is_active), is_root=owner_id is not None and u.id == owner_id,
    )


async def _resolve_role(db: AsyncSession, current_user, account_id: int, role: str):
    """A member's role is a platform role an account may hand out, or one of
    this account's own custom roles."""
    from app.db.models import Role
    from app.api.tenancy import ASSIGNABLE_ROLES
    allowed = ASSIGNABLE_ROLES + (("admin",) if current_user.get("is_superuser") else ())
    row = (await db.execute(select(Role).where(
        Role.name == role,
        (Role.account_id == account_id) | (Role.account_id.is_(None)),
    ).order_by(Role.account_id.is_(None)))).scalars().first()
    if row is None or (row.account_id is None and role not in allowed):
        raise HTTPException(
            status_code=422,
            detail=f"Role must be one of: {', '.join(allowed)}, or a custom role of this account",
        )
    return row


async def _owner_id(db: AsyncSession, account_id: int) -> Optional[int]:
    return (await db.execute(select(Account.owner_user_id).where(Account.id == account_id))).scalar()


async def _get_member(db: AsyncSession, account_id: int, user_id: int):
    from app.db.models import User
    user = await db.get(User, user_id)
    if not user or user.account_id != account_id:
        raise HTTPException(status_code=404, detail="Member not found")
    return user


@router.get("/{account_id}/members", response_model=List[MemberResponse],
            summary="List the users in an account")
async def list_members(
    account_id: int,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("user:list")),
):
    from app.db.models import User
    _assert_account_access(current_user, account_id)
    owner = await _owner_id(db, account_id)
    rows = (await db.execute(select(User).where(User.account_id == account_id).order_by(User.id))).scalars().all()
    # Root first
    rows = sorted(rows, key=lambda u: (u.id != owner, u.id))
    return [_member(u, owner) for u in rows]


@router.post("/{account_id}/members", response_model=MemberResponse, status_code=201,
             summary="Add an existing user (who signed up without an account) to this account")
async def add_member(
    account_id: int,
    payload: MemberAdd,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:assign")),
):
    from app.db.models import User
    from app.api.tenancy import set_roles
    _assert_account_access(current_user, account_id)
    if not await db.get(Account, account_id):
        raise HTTPException(status_code=404, detail="Account not found")
    role = await _resolve_role(db, current_user, account_id, payload.role)

    email = payload.email.strip()
    user = (await db.execute(select(User).where(User.email == email))).scalars().first()
    if user is None:
        raise HTTPException(
            status_code=404,
            detail="No user has signed up with that email yet. Ask them to sign up "
                   "first, leaving 'Create my own account' unticked.",
        )
    if user.is_superuser:
        raise HTTPException(status_code=409, detail="That user can't be added to an account")
    if user.account_id is not None and user.account_id != account_id:
        raise HTTPException(status_code=409, detail="That user already belongs to another account")
    if user.account_id == account_id:
        raise HTTPException(status_code=409, detail="That user is already a member of this account")

    user.account_id = account_id
    await set_roles(db, user, [role])
    await db.commit()
    await db.refresh(user)
    return _member(user, await _owner_id(db, account_id))


@router.patch("/{account_id}/members/{user_id}", response_model=MemberResponse,
              summary="Change a member's role")
async def update_member(
    account_id: int,
    user_id: int,
    payload: MemberUpdate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:assign")),
):
    from app.api.tenancy import ensure_not_root, set_roles
    _assert_account_access(current_user, account_id)
    user = await _get_member(db, account_id, user_id)
    await ensure_not_root(db, user, "change their owner role")
    role = await _resolve_role(db, current_user, account_id, payload.role)
    await set_roles(db, user, [role])
    await db.commit()
    await db.refresh(user)
    return _member(user, await _owner_id(db, account_id))


@router.delete("/{account_id}/members/{user_id}", status_code=204,
               summary="Remove a user from this account (their sign-in stays; they lose access)")
async def remove_member(
    account_id: int,
    user_id: int,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:assign")),
):
    from app.api.tenancy import ensure_not_root, set_single_role
    _assert_account_access(current_user, account_id)
    user = await _get_member(db, account_id, user_id)
    await ensure_not_root(db, user, "remove them from the account")
    if user_id == current_user.get("id"):
        raise HTTPException(status_code=400, detail="You can't remove yourself")
    user.account_id = None
    await set_single_role(db, user, "viewer")
    await db.commit()
