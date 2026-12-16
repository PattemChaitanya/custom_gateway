"""Give connectors an owning account (tenant isolation).

Connectors made before this migration keep account_id NULL; only platform
superusers see those until they are assigned to an account.
"""

from alembic import op
import sqlalchemy as sa

revision = '0012_connector_account'
down_revision = '0011_add_request_logs'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'connectors',
        sa.Column('account_id', sa.Integer(),
                  sa.ForeignKey('accounts.id', ondelete='CASCADE'), nullable=True),
    )
    op.create_index('ix_connectors_account_id', 'connectors', ['account_id'])
    # Connectors tied to an API inherit that API's account.
    op.execute(
        "UPDATE connectors c SET account_id = a.account_id "
        "FROM apis a WHERE c.api_id = a.id AND c.account_id IS NULL"
    )


def downgrade() -> None:
    op.drop_index('ix_connectors_account_id', table_name='connectors')
    op.drop_column('connectors', 'account_id')
