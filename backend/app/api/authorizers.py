"""Authorizers management router: roles, permissions and who holds them.

Ownership
---------
* **Platform** roles and permissions (``account_id IS NULL``) are seeded and
  shared by every account. Only superusers create, edit or delete them.
* **Custom** roles and permissions belong to the account of whoever made them,
  like APIs do. Other accounts never see them (404). Inside the account,
  anyone with ``role:create`` / ``role:update`` / ``role:delete`` manages them.
* A custom role can only grant permissions its creator already holds, plus the
  account's own custom permissions, so nobody can mint more power than they
  have.
* An account's root owner (``accounts.owner_user_id``) always keeps the
  platform "owner" role.
"""

from typing import List, Optional
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, Field
from app.db.connector import get_db
from app.db.models import Permission, Role, User, UserRole
from app.authorizers.rbac import RBACManager, require_permission
from app.api.tenancy import (
    ASSIGNABLE_ROLES,
    ROOT_ROLE,
    ensure_not_root,
    ensure_same_account,
    is_account_root,
    is_superuser,
    scope_clause,
    set_roles,
    tenant_filter,
)

router = APIRouter(prefix="/api/authorizers", tags=["Authorizers"])

PLATFORM_ONLY = "Platform {kind}s are shared by every account; only the platform team can change them."


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def to_isoformat(dt) -> Optional[str]:
    if dt is None:
        return None
    if isinstance(dt, datetime):
        return dt.isoformat()
    return str(dt)


def _normalize_permissions(perms) -> List[str]:
    """Permissions stored on a role as a list of names."""
    out = []
    for p in perms or []:
        if isinstance(p, dict):
            out.append(str(p.get("name", p.get("id", p))))
        elif hasattr(p, "name"):
            out.append(str(p.name))
        else:
            out.append(str(p))
    return out


def _owner_account(actor) -> Optional[int]:
    """Account new custom rows go to. A superuser with no account creates
    platform rows (None)."""
    if is_superuser(actor):
        return getattr(actor, "account_id", None) if not hasattr(actor, "get") else actor.get("account_id")
    return tenant_filter(actor)


def _visible_or_404(actor, row, kind: str, row_id: int) -> None:
    if row is None:
        raise HTTPException(status_code=404, detail=f"{kind.capitalize()} {row_id} not found")
    if row.account_id is not None:
        ensure_same_account(actor, row.account_id, f"{kind.capitalize()} {row_id}")


def _editable_or_error(actor, row, kind: str, row_id: int) -> None:
    _visible_or_404(actor, row, kind, row_id)
    if row.account_id is None and not is_superuser(actor):
        raise HTTPException(status_code=403, detail=PLATFORM_ONLY.format(kind=kind))


async def _platform_name_taken(db: AsyncSession, model, name: str) -> bool:
    return (await db.execute(
        select(model.id).where(model.name == name, model.account_id.is_(None))
    )).first() is not None


async def _grantable(db: AsyncSession, actor, account_id: Optional[int]) -> Optional[set]:
    """Permission names *actor* may put on a role (None = anything)."""
    if is_superuser(actor):
        return None
    mine = await RBACManager(db).get_user_permissions(actor.get("id"))
    custom = (await db.execute(
        select(Permission.name).where(Permission.account_id == account_id)
    )).scalars().all()
    return set(mine) | set(custom)


async def _check_grant(db: AsyncSession, actor, account_id: Optional[int], perms: List[str]) -> None:
    allowed = await _grantable(db, actor, account_id)
    if allowed is None:
        return
    extra = sorted(set(perms) - allowed)
    if extra:
        raise HTTPException(
            status_code=422,
            detail=f"You can't grant permissions you don't have: {', '.join(extra)}",
        )


async def _sync_legacy(db: AsyncSession, user: User) -> None:
    """Keep users.roles (comma list shown in the UI) in step with user_roles."""
    names = (await db.execute(
        select(Role.name).join(UserRole, UserRole.role_id == Role.id)
        .where(UserRole.user_id == user.id).order_by(Role.account_id.is_not(None), Role.name)
    )).scalars().all()
    user.roles = ",".join(names) or None
    db.add(user)


async def _target_user(db: AsyncSession, actor, user_id: int) -> User:
    target = await db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail=f"User {user_id} not found")
    ensure_same_account(actor, target.account_id, f"User {user_id}")
    return target


async def _assignable_role(db: AsyncSession, actor, target: User, role_id: int) -> Role:
    """A role *actor* may give *target*: a platform role they're allowed to
    hand out, or a custom role of the target's own account."""
    role = await db.get(Role, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail=f"Role {role_id} not found")
    if role.account_id is not None:
        if role.account_id != target.account_id:
            raise HTTPException(status_code=404, detail=f"Role {role_id} not found")
        ensure_same_account(actor, role.account_id, f"Role {role_id}")
        return role
    if not is_superuser(actor) and role.name not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status_code=403,
            detail=f"You can assign these platform roles: {', '.join(ASSIGNABLE_ROLES)}, "
                   "or your account's custom roles",
        )
    return role


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class RoleCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100, pattern=r"^[A-Za-z0-9][A-Za-z0-9 _.\-]*$")
    description: Optional[str] = Field(None, max_length=500)
    permissions: List[str] = Field(default_factory=list)


class RoleUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100, pattern=r"^[A-Za-z0-9][A-Za-z0-9 _.\-]*$")
    description: Optional[str] = Field(None, max_length=500)
    permissions: Optional[List[str]] = None


class RoleResponse(BaseModel):
    id: int
    name: str
    description: Optional[str]
    permissions: List[str]
    account_id: Optional[int] = None
    scope: str = "platform"            # "platform" | "custom"
    created_at: str
    updated_at: Optional[str]


class PermissionCreate(BaseModel):
    name: str = Field(..., min_length=3, max_length=100, pattern=r"^[a-z0-9_\-]+:[a-z0-9_\-*]+$",
                      description="resource:action, e.g. report:export")
    resource: Optional[str] = Field(None, max_length=50)
    action: Optional[str] = Field(None, max_length=50)
    description: Optional[str] = Field(None, max_length=500)


class PermissionResponse(BaseModel):
    id: int
    name: str
    resource: str
    action: str
    description: Optional[str]
    account_id: Optional[int] = None
    scope: str = "platform"
    created_at: str


class UserRoleAssignment(BaseModel):
    user_id: int
    role_id: int


class UserRolesSet(BaseModel):
    role_ids: List[int] = Field(..., min_length=1, description="The user's complete set of roles")


def _role_out(r: Role) -> RoleResponse:
    return RoleResponse(
        id=r.id, name=r.name, description=r.description,
        permissions=_normalize_permissions(r.permissions),
        account_id=r.account_id, scope="platform" if r.account_id is None else "custom",
        created_at=to_isoformat(r.created_at) or "", updated_at=to_isoformat(r.updated_at),
    )


def _perm_out(p: Permission) -> PermissionResponse:
    return PermissionResponse(
        id=p.id, name=p.name, resource=p.resource, action=p.action, description=p.description,
        account_id=p.account_id, scope="platform" if p.account_id is None else "custom",
        created_at=to_isoformat(p.created_at) or "",
    )


# ---------------------------------------------------------------------------
# Roles
# ---------------------------------------------------------------------------

@router.post("/roles", response_model=RoleResponse, status_code=status.HTTP_201_CREATED)
async def create_role(
    role_data: RoleCreate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:create")),
):
    """Create a role. Superusers without an account make platform roles;
    everyone else makes a custom role for their own account."""
    account_id = _owner_account(current_user)
    name = role_data.name.strip()
    if account_id is not None and await _platform_name_taken(db, Role, name):
        raise HTTPException(status_code=409, detail=f"'{name}' is a platform role name; pick another")
    perms = sorted(set(role_data.permissions))
    await _check_grant(db, current_user, account_id, perms)
    try:
        role = await RBACManager(db).create_role(
            name=name, description=role_data.description, permissions=perms, account_id=account_id,
        )
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail=f"A role named '{name}' already exists")
    return _role_out(role)


@router.get("/roles", response_model=List[RoleResponse])
async def list_roles(
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:list")),
):
    """Platform roles plus your account's custom roles."""
    rows = await RBACManager(db).list_roles(scope_clause(Role, current_user))
    return [_role_out(r) for r in rows]


@router.get("/roles/{role_id}", response_model=RoleResponse)
async def get_role(
    role_id: int,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:read")),
):
    role = await db.get(Role, role_id)
    _visible_or_404(current_user, role, "role", role_id)
    return _role_out(role)


@router.put("/roles/{role_id}", response_model=RoleResponse)
async def update_role(
    role_id: int,
    role_data: RoleUpdate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:update")),
):
    role = await db.get(Role, role_id)
    _editable_or_error(current_user, role, "role", role_id)
    old_name = role.name
    if role_data.name is not None and role_data.name.strip() != old_name:
        new = role_data.name.strip()
        if role.account_id is None:
            raise HTTPException(status_code=409, detail="Platform roles can't be renamed")
        if await _platform_name_taken(db, Role, new):
            raise HTTPException(status_code=409, detail=f"'{new}' is a platform role name; pick another")
        role.name = new
    if role_data.description is not None:
        role.description = role_data.description
    if role_data.permissions is not None:
        perms = sorted(set(role_data.permissions))
        await _check_grant(db, current_user, role.account_id, perms)
        role.permissions = perms
    try:
        await db.flush()
        if role.name != old_name:
            holders = (await db.execute(
                select(User).join(UserRole, UserRole.user_id == User.id).where(UserRole.role_id == role.id)
            )).scalars().all()
            for u in holders:
                await _sync_legacy(db, u)
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail=f"A role named '{role_data.name}' already exists")
    await db.refresh(role)
    return _role_out(role)


@router.delete("/roles/{role_id}", status_code=status.HTTP_200_OK)
async def delete_role(
    role_id: int,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:delete")),
):
    role = await db.get(Role, role_id)
    _editable_or_error(current_user, role, "role", role_id)
    if role.account_id is None and role.name in (*ASSIGNABLE_ROLES, "admin"):
        raise HTTPException(status_code=409, detail=f"The '{role.name}' role is built in and can't be deleted")
    holders = (await db.execute(
        select(User).join(UserRole, UserRole.user_id == User.id).where(UserRole.role_id == role.id)
    )).scalars().all()
    await db.delete(role)
    await db.flush()
    for u in holders:
        await _sync_legacy(db, u)
    await db.commit()
    return {"message": f"Role {role_id} deleted", "users_affected": len(holders)}


# ---------------------------------------------------------------------------
# Permissions
# ---------------------------------------------------------------------------

@router.post("/permissions", response_model=PermissionResponse, status_code=status.HTTP_201_CREATED)
async def create_permission(
    permission_data: PermissionCreate,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:create")),
):
    """Create a permission: a platform one (superuser without an account) or a
    custom one for your account. Custom permissions are labels your own
    services can check; the gateway's built-in checks use platform ones."""
    account_id = _owner_account(current_user)
    name = permission_data.name.strip()
    if account_id is not None and await _platform_name_taken(db, Permission, name):
        raise HTTPException(status_code=409, detail=f"'{name}' is a platform permission already")
    resource, action = name.split(":", 1)
    try:
        perm = await RBACManager(db).create_permission(
            name=name,
            resource=permission_data.resource or resource,
            action=permission_data.action or action,
            description=permission_data.description,
            account_id=account_id,
        )
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail=f"A permission named '{name}' already exists")
    return _perm_out(perm)


@router.get("/permissions", response_model=List[PermissionResponse])
async def list_permissions(
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:list")),
):
    rows = await RBACManager(db).list_permissions(scope_clause(Permission, current_user))
    return [_perm_out(p) for p in rows]


@router.get("/permissions/{permission_id}", response_model=PermissionResponse)
async def get_permission(
    permission_id: int,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:read")),
):
    perm = await db.get(Permission, permission_id)
    _visible_or_404(current_user, perm, "permission", permission_id)
    return _perm_out(perm)


@router.delete("/permissions/{permission_id}", status_code=status.HTTP_200_OK)
async def delete_permission(
    permission_id: int,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:delete")),
):
    perm = await db.get(Permission, permission_id)
    _editable_or_error(current_user, perm, "permission", permission_id)
    # Take it off the roles that grant it (same account, or all for platform)
    q = select(Role)
    if perm.account_id is not None:
        q = q.where(Role.account_id == perm.account_id)
    for role in (await db.execute(q)).scalars().all():
        names = _normalize_permissions(role.permissions)
        if perm.name in names:
            role.permissions = [n for n in names if n != perm.name]
    await db.delete(perm)
    await db.commit()
    return {"message": f"Permission {permission_id} deleted"}


# ---------------------------------------------------------------------------
# Who holds which role
# ---------------------------------------------------------------------------

@router.put("/users/{user_id}/roles", response_model=List[RoleResponse])
async def set_user_roles(
    user_id: int,
    payload: UserRolesSet,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:assign")),
):
    """Replace a user's roles with exactly *role_ids*."""
    target = await _target_user(db, current_user, user_id)
    roles = [await _assignable_role(db, current_user, target, rid) for rid in dict.fromkeys(payload.role_ids)]
    if await is_account_root(db, target) and not any(
        r.name == ROOT_ROLE and r.account_id is None for r in roles
    ):
        await ensure_not_root(db, target, "take away their owner role")
    await set_roles(db, target, roles)
    await db.commit()
    return [_role_out(r) for r in roles]


@router.post("/users/assign-role", status_code=status.HTTP_200_OK)
async def assign_role_to_user(
    assignment: UserRoleAssignment,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:assign")),
):
    """Add one role to a user (keeps their others)."""
    target = await _target_user(db, current_user, assignment.user_id)
    role = await _assignable_role(db, current_user, target, assignment.role_id)
    await RBACManager(db).assign_role_to_user(target.id, role.id)
    await _sync_legacy(db, target)
    await db.commit()
    return {"message": f"Role {role.name} assigned to user {target.id}"}


@router.delete("/users/{user_id}/roles/{role_id}", status_code=status.HTTP_200_OK)
async def remove_role_from_user(
    user_id: int,
    role_id: int,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:assign")),
):
    target = await _target_user(db, current_user, user_id)
    role = await _assignable_role(db, current_user, target, role_id)
    if role.name == ROOT_ROLE and role.account_id is None:
        await ensure_not_root(db, target, "take away their owner role")
    if not await RBACManager(db).remove_role_from_user(target.id, role.id):
        raise HTTPException(status_code=404, detail="That user doesn't have this role")
    await _sync_legacy(db, target)
    await db.commit()
    return {"message": f"Role {role.name} removed from user {target.id}"}


@router.get("/users/{user_id}/roles", response_model=List[RoleResponse])
async def get_user_roles(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_permission("role:read")),
):
    target = await _target_user(db, current_user, user_id)
    rows = (await db.execute(
        select(Role).join(UserRole, UserRole.role_id == Role.id).where(UserRole.user_id == target.id)
        .order_by(Role.account_id.is_not(None), Role.name)
    )).scalars().all()
    return [_role_out(r) for r in rows]
