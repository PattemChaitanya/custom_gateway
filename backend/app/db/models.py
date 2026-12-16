from sqlalchemy import CheckConstraint, Column, Integer, String, Boolean, DateTime, ForeignKey, func, JSON, Text, UniqueConstraint, Enum as SAEnum, Index, text
from sqlalchemy.orm import relationship
from sqlalchemy.orm import declarative_base
from sqlalchemy.ext.hybrid import hybrid_property

# use SQLAlchemy 2.0 compatible declarative_base import
Base = declarative_base()


class Account(Base):
    """Top-level tenant/account entity.

    Every resource in the system (APIs, keys, secrets, environments, …) is
    scoped to exactly one Account.  This mirrors the AWS-style model where
    each customer account gets its own isolated API plane.

    plan values: 'free' | 'pro' | 'enterprise'
    status values: 'active' | 'suspended' | 'deleted'
    slug must start with a lowercase letter — ensures it is always
    distinguishable from a numeric api_id in the gateway URL path.
    """
    __tablename__ = "accounts"
    __table_args__ = (
        # Slug must start with a letter so /gw/{account_slug}/{api_id}/... is unambiguous
        CheckConstraint("slug ~ '^[a-z][a-z0-9\\-]*$'", name="ck_accounts_slug_format"),
    )

    id = Column(Integer, primary_key=True, index=True)
    # URL-safe unique identifier, e.g. "acme-corp" — used in gateway routing
    slug = Column(String(63), nullable=False, unique=True, index=True)
    name = Column(String(255), nullable=False)
    plan = Column(String(50), nullable=False, default="free")
    status = Column(String(50), nullable=False, default="active", index=True)
    # The user who created the account (its root). They can't be removed,
    # demoted, deactivated or deleted by anyone, themselves included. Plain
    # integer rather than a FK: users already point at accounts, and a
    # second FK the other way would make the two tables a cycle.
    owner_user_id = Column(Integer, nullable=True, index=True)
    # Optional metadata (contact email, billing info, etc.)
    metadata_json = Column(JSON, name="metadata", nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    users = relationship("User", back_populates="account")
    apis = relationship("API", back_populates="account")
    api_keys = relationship("APIKey", back_populates="account")
    secrets = relationship("Secret", back_populates="account")
    environments = relationship("Environment", back_populates="account")
    audit_logs = relationship("AuditLog", back_populates="account")
    metrics = relationship("Metric", back_populates="account")


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(320), unique=True, nullable=False, index=True)
    hashed_password = Column(String, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    is_superuser = Column(Boolean, default=False, nullable=False)
    # optional comma-separated roles field for simple RBAC (e.g. 'admin,editor')
    roles = Column(String, default='', nullable=True)
    # Account this user belongs to. NULL = superuser with cross-account access.
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    account = relationship("Account", back_populates="users")

    refresh_tokens = relationship(
        "RefreshToken", back_populates="user", cascade="all, delete-orphan")


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    id = Column(Integer, primary_key=True, index=True)
    token = Column(String, unique=True, nullable=False, index=True)
    user_id = Column(Integer, ForeignKey(
        "users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)
    revoked = Column(Boolean, default=False)

    user = relationship("User", back_populates="refresh_tokens")


class OTP(Base):
    __tablename__ = "otps"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(320), nullable=False, index=True)
    otp_hash = Column(String, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)
    attempts = Column(Integer, default=0)
    consumed = Column(Boolean, default=False)
    transport = Column(String, nullable=True)  # e.g. 'email' or 'sms'


class API(Base):
    __tablename__ = "apis"
    __table_args__ = (
        # Name+version must be unique within an account (not globally)
        UniqueConstraint('account_id', 'name', 'version', name='uq_api_account_name_version'),
    )

    id = Column(Integer, primary_key=True, index=True)
    # Account this API belongs to
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String, nullable=False, index=True)
    version = Column(String, nullable=False, index=True)
    description = Column(Text, nullable=True)
    owner_id = Column(Integer, ForeignKey(
        "users.id", ondelete="SET NULL"), nullable=True, index=True)
    # Lifecycle status: draft | active | deprecated
    status = Column(String, nullable=False, default="draft", index=True)
    # Space-separated HTTP methods from config.routes, e.g. "GET POST".
    # Denormalised from the JSON config so the APIs list can search and
    # index by method; kept in sync by crud.create_api / update_api.
    methods = Column(String, nullable=True, index=True)
    # optional API type (rest/graphql) stored as a simple string for quick queries
    type = Column(String, nullable=True)
    # resource column can store structured resource metadata (JSON)
    resource = Column(JSON, nullable=True)
    config = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    account = relationship("Account", back_populates="apis")
    # Ordered oldest first: the gateway enforces the first auth policy, schema
    # and backend pool, and every rate limit.
    schemas = relationship("Schema", back_populates="api",
                           cascade="all, delete-orphan", order_by="Schema.id")
    auth_policies = relationship(
        "AuthPolicy", back_populates="api", cascade="all, delete-orphan", order_by="AuthPolicy.id")
    rate_limits = relationship(
        "RateLimit", back_populates="api", cascade="all, delete-orphan", order_by="RateLimit.id")
    connectors = relationship(
        "Connector", back_populates="api", cascade="all, delete-orphan")
    deployments = relationship(
        "APIDeployment", back_populates="api", cascade="all, delete-orphan")
    backend_pools = relationship(
        "BackendPool", back_populates="api", cascade="all, delete-orphan", order_by="BackendPool.id")


class Schema(Base):
    __tablename__ = "schemas"

    id = Column(Integer, primary_key=True, index=True)
    api_id = Column(Integer, ForeignKey(
        "apis.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False, index=True)
    # store JSON Schema or raw schema text
    definition = Column(JSON, nullable=True)
    raw = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    api = relationship("API", back_populates="schemas")


class AuthPolicy(Base):
    __tablename__ = "auth_policies"

    id = Column(Integer, primary_key=True, index=True)
    api_id = Column(Integer, ForeignKey(
        "apis.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False, index=True)
    type = Column(String, nullable=False)  # e.g. 'apiKey', 'oauth2', 'jwt'
    config = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    api = relationship("API", back_populates="auth_policies")


class RateLimit(Base):
    __tablename__ = "rate_limits"

    __table_args__ = (
        CheckConstraint(
            "key_type IN ('global', 'per-ip', 'per-key')",
            name="ck_rate_limits_key_type",
        ),
        CheckConstraint(
            "algorithm IN ('fixed_window', 'sliding_window', 'token_bucket')",
            name="ck_rate_limits_algorithm",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    api_id = Column(Integer, ForeignKey(
        "apis.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False, index=True)
    # per-key, per-ip, global — constrained by ck_rate_limits_key_type
    key_type = Column(String, nullable=False, default='global')
    # fixed_window, sliding_window, token_bucket — constrained by ck_rate_limits_algorithm
    algorithm = Column(String, nullable=False, default='fixed_window')
    limit = Column(Integer, nullable=False)
    window_seconds = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    api = relationship("API", back_populates="rate_limits")


class Connector(Base):
    __tablename__ = "connectors"

    id = Column(Integer, primary_key=True, index=True)
    api_id = Column(Integer, ForeignKey(
        "apis.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String, nullable=False, index=True)
    type = Column(String, nullable=False)  # e.g. 'http', 'lambda', 'kafka'
    config = Column(JSON, nullable=True)
    # Owning account (tenant). NULL only for connectors made before
    # accounts existed; those are visible to superusers only.
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="CASCADE"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    api = relationship("API", back_populates="connectors")


class Environment(Base):
    __tablename__ = "environments"
    __table_args__ = (
        # slug must be unique within an account, not globally
        UniqueConstraint("account_id", "slug", name="uq_environment_account_slug"),
    )

    id = Column(Integer, primary_key=True, index=True)
    # Account this environment belongs to. NULL = system-wide default environments.
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String, nullable=False, index=True)
    slug = Column(String, nullable=False, index=True)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    account = relationship("Account", back_populates="environments")


class APIKey(Base):
    __tablename__ = "api_keys"

    id = Column(Integer, primary_key=True, index=True)
    # Account this key belongs to — scopes which APIs it can access
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="CASCADE"), nullable=True, index=True)
    key = Column(String, nullable=False, unique=True, index=True)
    label = Column(String, nullable=True)
    scopes = Column(String, nullable=True)  # comma-separated scopes
    revoked = Column(Boolean, default=False)
    environment_id = Column(Integer, ForeignKey(
        "environments.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=True)
    last_used_at = Column(DateTime(timezone=True), nullable=True)
    usage_count = Column(Integer, default=0)
    metadata_json = Column(JSON, name="metadata", nullable=True)

    account = relationship("Account", back_populates="api_keys")
    environment = relationship("Environment")


class ModuleMetadata(Base):
    __tablename__ = "module_metadata"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, index=True)
    version = Column(String, nullable=True)
    description = Column(Text, nullable=True)
    # 'metadata' is a reserved attribute on Declarative classes; store JSON here
    metadata_json = Column(JSON, name="metadata", nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class Secret(Base):
    __tablename__ = "secrets"
    __table_args__ = (
        # Name must be unique within an account, not globally
        UniqueConstraint("account_id", "name", name="uq_secret_account_name"),
    )

    id = Column(Integer, primary_key=True, index=True)
    # Account this secret belongs to. NULL = system/superuser secret.
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="CASCADE"), nullable=True, index=True)
    name = Column(String, nullable=False, index=True)
    value = Column(Text, nullable=False)  # Encrypted value
    description = Column(Text, nullable=True)
    tags = Column(String, nullable=True)  # comma-separated tags
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    account = relationship("Account", back_populates="secrets")

    # Hybrid property for test compatibility - works both in Python and SQL
    @hybrid_property
    def key(self):
        """Alias for 'name' attribute for test compatibility."""
        return self.name

    @key.expression
    def key(cls):
        """SQL expression for key (maps to name column)."""
        return cls.name

    @hybrid_property
    def encrypted_value(self):
        """Alias for 'value' attribute for test compatibility."""
        return self.value

    @encrypted_value.expression
    def encrypted_value(cls):
        """SQL expression for encrypted_value (maps to value column)."""
        return cls.value


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    # Account this log entry belongs to for tenant-scoped audit queries
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="SET NULL"), nullable=True, index=True)
    timestamp = Column(DateTime(timezone=True),
                       server_default=func.now(), index=True)
    user_id = Column(Integer, ForeignKey(
        "users.id", ondelete="SET NULL"), nullable=True, index=True)
    # CREATE, UPDATE, DELETE, LOGIN, etc.
    action = Column(String, nullable=False, index=True)
    # API, User, Key, etc.
    resource_type = Column(String, nullable=True, index=True)
    resource_id = Column(String, nullable=True)
    ip_address = Column(String, nullable=True)
    user_agent = Column(String, nullable=True)
    metadata_json = Column(JSON, name="metadata", nullable=True)
    status = Column(String, nullable=True)  # success, failure
    error_message = Column(Text, nullable=True)

    account = relationship("Account", back_populates="audit_logs")
    user = relationship("User")


class Metric(Base):
    __tablename__ = "metrics"

    id = Column(Integer, primary_key=True, index=True)
    # Account this metric belongs to for per-tenant usage metering
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="SET NULL"), nullable=True, index=True)
    timestamp = Column(DateTime(timezone=True),
                       server_default=func.now(), index=True)
    # request, latency, error
    metric_type = Column(String, nullable=False, index=True)
    endpoint = Column(String, nullable=True, index=True)
    method = Column(String, nullable=True)
    status_code = Column(Integer, nullable=True)
    latency_ms = Column(Integer, nullable=True)
    api_id = Column(Integer, ForeignKey(
        "apis.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey(
        "users.id", ondelete="SET NULL"), nullable=True)
    metadata_json = Column(JSON, name="metadata", nullable=True)

    account = relationship("Account", back_populates="metrics")
    api = relationship("API")
    user = relationship("User")


class BackendPool(Base):
    __tablename__ = "backend_pools"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, unique=True, index=True)
    api_id = Column(Integer, ForeignKey(
        "apis.id", ondelete="CASCADE"), nullable=True, index=True)
    # round_robin, least_connections, weighted
    algorithm = Column(String, nullable=False, default='round_robin')
    # List of backend URLs with weights
    backends = Column(JSON, nullable=False)
    health_check_url = Column(String, nullable=True)
    health_check_interval = Column(Integer, default=30)  # seconds
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    api = relationship("API", back_populates="backend_pools")


class LoadBalancer(Base):
    __tablename__ = "load_balancers"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    api_id = Column(Integer, ForeignKey(
        "apis.id", ondelete="CASCADE"), nullable=True, index=True)
    algorithm = Column(String, nullable=False, default='round_robin')
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    api = relationship("API")


class Backend(Base):
    __tablename__ = "backends"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    load_balancer_id = Column(Integer, ForeignKey(
        "load_balancers.id", ondelete="CASCADE"), nullable=False, index=True)
    url = Column(String, nullable=False)
    weight = Column(Integer, default=1)
    healthy = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    load_balancer = relationship("LoadBalancer")


class Permission(Base):
    __tablename__ = "permissions"
    __table_args__ = (
        Index("uq_permissions_platform_name", "name", unique=True,
              postgresql_where=text("account_id IS NULL"), sqlite_where=text("account_id IS NULL")),
        Index("uq_permissions_account_name", "account_id", "name", unique=True,
              postgresql_where=text("account_id IS NOT NULL"), sqlite_where=text("account_id IS NOT NULL")),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    # Unique among platform permissions, and within one account
    # (partial unique indexes, see migration 0014)
    name = Column(String, nullable=False, index=True)
    # e.g., 'api', 'user', 'key'
    resource = Column(String, nullable=False, index=True)
    # e.g., 'create', 'read', 'update', 'delete'
    action = Column(String, nullable=False, index=True)
    description = Column(Text, nullable=True)
    # NULL = platform-owned (seeded, shared by every account, superusers edit).
    # Set = a custom one that belongs to that account only.
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class Role(Base):
    __tablename__ = "roles"
    __table_args__ = (
        Index("uq_roles_platform_name", "name", unique=True,
              postgresql_where=text("account_id IS NULL"), sqlite_where=text("account_id IS NULL")),
        Index("uq_roles_account_name", "account_id", "name", unique=True,
              postgresql_where=text("account_id IS NOT NULL"), sqlite_where=text("account_id IS NOT NULL")),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    # Unique among platform roles, and within one account (migration 0014)
    name = Column(String, nullable=False, index=True)
    description = Column(Text, nullable=True)
    # NULL = platform-owned (seeded, shared by every account, superusers edit).
    # Set = a custom one that belongs to that account only.
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=True, index=True)
    # List of permission IDs or names
    permissions = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())


class UserRole(Base):
    __tablename__ = "user_roles"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey(
        "users.id", ondelete="CASCADE"), nullable=False, index=True)
    role_id = Column(Integer, ForeignKey(
        "roles.id", ondelete="CASCADE"), nullable=False, index=True)
    assigned_at = Column(DateTime(timezone=True), server_default=func.now())

    user = relationship("User")
    role = relationship("Role")


class ModuleScript(Base):
    __tablename__ = "module_scripts"

    id = Column(Integer, primary_key=True, index=True)
    module_id = Column(Integer, ForeignKey(
        "module_metadata.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False, index=True)
    # python, javascript, bash, etc.
    script_type = Column(String, nullable=False)
    content = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    module = relationship("ModuleMetadata")


class Instance(Base):
    """Per-account gateway runtime instance.

    Tracks the Docker container spawned for each account's isolated gateway.
    status values: 'provisioning' | 'running' | 'stopped' | 'expired' | 'error'
    expires_at = created_at + 48h (enforced by the expiry scheduler).
    """
    __tablename__ = "instances"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    container_id = Column(String, nullable=True)
    port = Column(Integer, nullable=False)
    status = Column(String(50), nullable=False, default="provisioning", index=True)
    gateway_url = Column(String, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)

    account = relationship("Account", backref="instance")


class GatewayRoute(Base):
    """Per-account gateway route — proxied by the Node.js runtime.

    method values: GET | POST | PUT | PATCH | DELETE | ANY
    validation_schema stores a JSON Schema dict (optional).
    """
    __tablename__ = "gateway_routes"
    __table_args__ = (
        CheckConstraint(
            "method IN ('GET','POST','PUT','PATCH','DELETE','ANY')",
            name="ck_gateway_routes_method",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    path = Column(String, nullable=False)
    method = Column(String(10), nullable=False, default="ANY")
    target_url = Column(String, nullable=False)
    auth_required = Column(Boolean, nullable=False, default=False)
    # Optional JSON Schema for request validation (path/query/body/headers)
    validation_schema = Column(JSON, nullable=True)
    active = Column(Boolean, nullable=False, default=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    account = relationship("Account", backref="gateway_routes")


class RequestLog(Base):
    """Per-request log entry pushed from the gateway runtime in batches.

    Partitioned by account_id at the PostgreSQL level (see migration 0011).
    On SQLite/in-memory fallback the table is unpartitioned but otherwise identical.
    """
    __tablename__ = "request_logs"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey(
        "accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    # FK to gateway_routes.id — nullable because a route may be deleted later
    route_id = Column(Integer, ForeignKey(
        "gateway_routes.id", ondelete="SET NULL"), nullable=True, index=True)
    method = Column(String(10), nullable=False)
    path = Column(String, nullable=False)
    status_code = Column(Integer, nullable=False, index=True)
    latency_ms = Column(Integer, nullable=False)
    timestamp = Column(DateTime(timezone=True), nullable=False, index=True)


class APIDeployment(Base):
    """Associates a registered API with a deployment environment.

    An API starts as ``draft``.  Deploying it to an environment sets
    the API's status to ``active`` and creates an ``APIDeployment`` row.
    Each environment gets at most one deployment per API (enforced by
    the unique constraint on ``api_id`` + ``environment_id``).

    ``target_url_override`` — when set, the gateway uses this URL for
    requests routed to this specific environment instead of the API's
    global ``config.target_url``.
    """
    __tablename__ = "api_deployments"
    __table_args__ = (
        UniqueConstraint("api_id", "environment_id",
                         name="uq_api_deployment_api_env"),
    )

    id = Column(Integer, primary_key=True, index=True)
    api_id = Column(Integer, ForeignKey(
        "apis.id", ondelete="CASCADE"), nullable=False, index=True)
    environment_id = Column(Integer, ForeignKey(
        "environments.id", ondelete="CASCADE"), nullable=False, index=True)
    # deployed | inactive
    status = Column(String, nullable=False, default="deployed", index=True)
    # Per-environment upstream URL override (overrides api.config.target_url)
    target_url_override = Column(String, nullable=True)
    # User who triggered the deployment (informational, no FK cascade)
    deployed_by = Column(Integer, ForeignKey(
        "users.id", ondelete="SET NULL"), nullable=True)
    deployed_at = Column(DateTime(timezone=True), server_default=func.now())
    notes = Column(Text, nullable=True)

    api = relationship("API", back_populates="deployments")
    environment = relationship("Environment")
