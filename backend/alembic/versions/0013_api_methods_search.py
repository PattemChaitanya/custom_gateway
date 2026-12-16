"""APIs list search: denormalised `methods` column + search indexes.

`methods` holds the route methods from config.routes ("GET POST") so the
list can filter by method without parsing JSON per row. A trigram index
makes the name "contains" search use an index once the table is large.
"""

from alembic import op
import sqlalchemy as sa

revision = '0013_api_methods_search'
down_revision = '0012_connector_account'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('apis', sa.Column('methods', sa.String(), nullable=True))
    op.create_index('ix_apis_methods', 'apis', ['methods'])
    op.execute("""
        UPDATE apis SET methods = sub.m
        FROM (
            SELECT a.id,
                   string_agg(DISTINCT upper(coalesce(r->>'method', 'GET')), ' '
                              ORDER BY upper(coalesce(r->>'method', 'GET'))) AS m
            FROM apis a, json_array_elements(a.config->'routes') r
            WHERE json_typeof(a.config->'routes') = 'array'
            GROUP BY a.id
        ) sub
        WHERE apis.id = sub.id
    """)
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_apis_name_trgm "
        "ON apis USING gin (lower(name) gin_trgm_ops)"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_apis_name_trgm")
    op.drop_index('ix_apis_methods', table_name='apis')
    op.drop_column('apis', 'methods')
