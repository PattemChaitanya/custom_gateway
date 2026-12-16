from typing import Any, Dict, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func, or_, select

from ...db import models
import datetime


def _parse_datetime(value: Any) -> Optional[datetime.datetime]:
    if value is None:
        return None
    if isinstance(value, datetime.datetime):
        return value
    if isinstance(value, str):
        try:
            # handle trailing Z for UTC
            s = value
            if s.endswith('Z'):
                s = s.replace('Z', '+00:00')
            return datetime.datetime.fromisoformat(s)
        except Exception:
            return None
    return None


_HTTP_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ANY"}


def routes_methods(config: Any) -> Optional[str]:
    """config.routes -> "GET POST" (sorted, unique), or None if there are none."""
    routes = (config or {}).get("routes") if isinstance(config, dict) else None
    if not isinstance(routes, list):
        return None
    found = {
        str(r.get("method", "GET")).upper()
        for r in routes
        if isinstance(r, dict)
    } & _HTTP_METHODS
    return " ".join(sorted(found)) or None


async def create_api(
    db: AsyncSession | object,
    payload: Dict[str, Any],
    account_id: Optional[int] = None,
) -> models.API | object:
    """Create an API either in the SQL DB or in the in-memory fallback.

    The `db` argument can be an AsyncSession or an InMemoryDB instance. We
    detect the latter by the presence of an attribute `in_memory` on the
    object.

    ``account_id`` is set on the new record and used to scope the duplicate
    check.  Callers must pass the value from the authenticated user — it is
    never read from ``payload`` so tenants cannot forge ownership.
    """
    # In-memory path
    if getattr(db, "in_memory", False):
        return await db.create_api(payload)

    # SQLAlchemy path — check for existing API with same name+version within account
    dup_stmt = select(models.API).where(
        models.API.name == payload.get("name"),
        models.API.version == payload.get("version"),
    )
    if account_id is not None:
        dup_stmt = dup_stmt.where(models.API.account_id == account_id)
    existing = await db.execute(dup_stmt)
    if existing.scalar_one_or_none() is not None:
        raise ValueError("API with same name and version already exists")

    api = models.API(
        name=payload.get("name"),
        version=payload.get("version"),
        description=payload.get("description"),
        owner_id=payload.get("owner_id"),
        account_id=account_id,  # enforced by caller, never from payload
        # accept created/updated timestamps from snake_case or camelCase or from config._meta.ui
        created_at=_parse_datetime(
            payload.get("created_at") or payload.get("createdAt") or (payload.get("config") or {}).get("_meta", {}).get("ui", {}).get("createdAt") or (payload.get("config") or {}).get("_meta", {}).get("ui", {}).get("created_at")
        ),
        updated_at=_parse_datetime(
            payload.get("updated_at") or payload.get("updatedAt") or (payload.get("config") or {}).get("_meta", {}).get("ui", {}).get("updatedAt") or (payload.get("config") or {}).get("_meta", {}).get("ui", {}).get("updated_at")
        ),
        # accept top-level type/resource or embedded under config._meta.ui / config.resource
        type=(payload.get("type") or (payload.get("config") or {}).get("_meta", {}).get("ui", {}).get("type")),
        resource=(payload.get("resource") or (payload.get("config") or {}).get("resource") or (payload.get("config") or {}).get("_meta", {}).get("ui", {}).get("resource")),
        config=payload.get("config"),
        methods=routes_methods(payload.get("config")),
    )
    db.add(api)
    await db.commit()
    await db.refresh(api)
    return api


_STATUSES = {"draft", "active", "deprecated"}


def search_terms(q: Optional[str]) -> List[str]:
    return [t for t in (q or "").strip().split() if t][:5]


def _term_clause(term: str):
    """One search word matches the API name (contains), version (prefix,
    "v1" also matches "1.x"), status (exact) or a route method (exact)."""
    t = term.lower()
    like = t.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    clauses = [
        func.lower(models.API.name).like(f"%{like}%", escape="\\"),
        func.lower(models.API.version).like(f"{like.lstrip('v')}%", escape="\\"),
    ]
    if t in _STATUSES:
        clauses.append(models.API.status == t)
    if t.upper() in _HTTP_METHODS:
        # methods is "GET POST": pad with spaces so "GET" can't match "GETX"
        clauses.append((" " + func.coalesce(models.API.methods, "") + " ").like(f"% {t.upper()} %"))
    return or_(*clauses)


async def list_apis(
    db: AsyncSession | object,
    account_id: Optional[int] = None,
    q: Optional[str] = None,
) -> List[models.API] | List[object]:
    """List APIs, optionally filtered by search words (all must match)."""
    if getattr(db, "in_memory", False):
        return await db.list_apis()
    stmt = select(models.API)
    if account_id is not None:
        stmt = stmt.where(models.API.account_id == account_id)
    for term in search_terms(q):
        stmt = stmt.where(_term_clause(term))
    stmt = stmt.order_by(models.API.name, models.API.version)
    result = await db.execute(stmt)
    return result.scalars().all()


async def get_api(
    db: AsyncSession | object,
    api_id: int,
    account_id: Optional[int] = None,
) -> Optional[models.API] | Optional[object]:
    if getattr(db, "in_memory", False):
        return await db.get_api(api_id)
    stmt = select(models.API).where(models.API.id == api_id)
    if account_id is not None:
        stmt = stmt.where(models.API.account_id == account_id)
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def update_api(db: AsyncSession | object, api: models.API | object, patch: Dict[str, Any]) -> models.API | object:
    if getattr(db, "in_memory", False):
        return await db.update_api(api, patch)
    # normalize camelCase timestamp keys to model attribute names and parse them
    if 'createdAt' in patch and patch.get('createdAt') is not None:
        patch['created_at'] = _parse_datetime(patch.get('createdAt'))
        del patch['createdAt']
    if 'updatedAt' in patch and patch.get('updatedAt') is not None:
        patch['updated_at'] = _parse_datetime(patch.get('updatedAt'))
        del patch['updatedAt']

    for k, v in patch.items():
        if v is not None and hasattr(api, k):
            # if setting timestamps, ensure datetime
            if k in ('created_at', 'updated_at'):
                dt = _parse_datetime(v)
                if dt is not None:
                    setattr(api, k, dt)
            else:
                setattr(api, k, v)
    if "config" in patch and patch["config"] is not None:
        api.methods = routes_methods(patch["config"])
    db.add(api)
    await db.commit()
    await db.refresh(api)
    return api


async def delete_api(db: AsyncSession | object, api: models.API | object) -> None:
    if getattr(db, "in_memory", False):
        return await db.delete_api(api)
    await db.delete(api)
    await db.commit()

