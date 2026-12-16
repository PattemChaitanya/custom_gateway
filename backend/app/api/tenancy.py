"""Account (tenant) isolation helpers shared by the management routers.

Rules
-----
* A **superuser** is a platform operator: no account filter applies.
* Every other user must belong to exactly one account (``users.account_id``).
  A user with no account is *pending*: they can sign in and see who they
  are, but every other endpoint answers 403 until an account's root user
  adds them (see ``auth_dependency.get_current_user``).
* Resources of another account are reported as 404, never 403, so their
  existence isn't leaked.
"""

from __future__ import annotations

import re
from typing import Any, Optional

from fastapi import HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Account, Role, User, UserRole

# Role given to the user who creates an account. Same powers as "admin"
# inside the account, minus editing the global role definitions.
ROOT_ROLE = "owner"

# Roles an account's root may hand out. "admin" edits global role
# definitions, so only a superuser may grant it.
ASSIGNABLE_ROLES = ("owner", "developer", "editor", "viewer")

NO_ACCOUNT_DETAIL = (
    "You are not a member of any account yet. Ask an account's root user "
    "to add you, or sign up again with 'Create my own account' ticked."
)


def _get(user: Any, key: str, default=None):
    if isinstance(user, dict):
        return user.get(key, default)
    return getattr(user, key, default)


def is_superuser(user: Any) -> bool:
    return bool(_get(user, "is_superuser", False))


def account_of(user: Any) -> Optional[int]:
    return _get(user, "account_id")


def tenant_filter(user: Any) -> Optional[int]:
    """Account id to filter by, or None for a superuser without an account."""
    acct = account_of(user)
    if acct is None and not is_superuser(user):
        # Defence in depth: get_current_user already blocks this case.
        raise HTTPException(status.HTTP_403_FORBIDDEN, NO_ACCOUNT_DETAIL)
    return acct


def require_superuser(user: Any, what: str = "This action") -> None:
    if not is_superuser(user):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"{what} is limited to platform superusers",
        )


def ensure_same_account(actor: Any, target_account_id: Optional[int], noun: str = "Resource") -> None:
    """404 unless *actor* may see something owned by *target_account_id*."""
    if is_superuser(actor):
        return
    if target_account_id is None or target_account_id != account_of(actor):
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"{noun} not found")


async def ensure_environment_usable(session: AsyncSession, account_id: Optional[int], env_id: Optional[int]) -> None:
    """An account may use the shared environments and its own, nobody else's."""
    if account_id is None or env_id is None:
        return
    from app.db.models import Environment
    env = (await session.execute(select(Environment).where(Environment.id == env_id))).scalars().first()
    if env is None or (env.account_id is not None and env.account_id != account_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Environment not found")


def role_names(user: Any) -> list[str]:
    """The user's role names from the legacy comma-separated column."""
    raw = _get(user, "roles") or ""
    return [r.strip() for r in str(raw).split(",") if r.strip()]


def scope_clause(model, actor: Any):
    """What a caller may see of roles/permissions: platform rows plus their
    own account's custom rows. Superusers see everything (None)."""
    if is_superuser(actor):
        return None
    acct = tenant_filter(actor)
    return (model.account_id.is_(None)) | (model.account_id == acct)


async def set_roles(session: AsyncSession, user: User, roles: list[Role]) -> None:
    """Replace the user's roles (user_roles rows + legacy column)."""
    user.roles = ",".join(r.name for r in roles) or None
    session.add(user)
    await session.execute(delete(UserRole).where(UserRole.user_id == user.id))
    for r in roles:
        session.add(UserRole(user_id=user.id, role_id=r.id))


async def set_single_role(session: AsyncSession, user: User, role_name: str) -> None:
    """Make the platform role *role_name* the user's only role."""
    role = (await session.execute(
        select(Role).where(Role.name == role_name, Role.account_id.is_(None))
    )).scalars().first()
    if role is None:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, f"Role '{role_name}' is missing")
    await set_roles(session, user, [role])


async def is_account_root(session: AsyncSession, user: User) -> bool:
    """True if *user* created (is the root owner of) their account."""
    if user.account_id is None:
        return False
    owner = (await session.execute(
        select(Account.owner_user_id).where(Account.id == user.account_id)
    )).scalar()
    return owner is not None and owner == user.id


ROOT_PROTECTED = (
    "{email} is the root owner of this account. Nobody, including them, "
    "can {what}. The root stays with the account for its whole life."
)


async def ensure_not_root(session: AsyncSession, user: User, what: str) -> None:
    """409 if *user* is their account's root owner."""
    if await is_account_root(session, user):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            ROOT_PROTECTED.format(email=user.email, what=what),
        )


async def unique_account_slug(session: AsyncSession, seed: str) -> str:
    """Turn e.g. an email's local part into a free slug like 'jane-doe-2'."""
    base = re.sub(r"[^a-z0-9]+", "-", seed.lower()).strip("-")
    if not base or not base[0].isalpha():
        base = f"acct-{base}".strip("-")
    base = base[:50]
    slug, n = base, 1
    while (await session.execute(select(Account.id).where(Account.slug == slug))).first():
        n += 1
        slug = f"{base}-{n}"
    return slug
