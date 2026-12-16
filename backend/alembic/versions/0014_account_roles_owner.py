"""Account-owned custom roles/permissions + each account's root owner.

* roles.account_id / permissions.account_id: NULL = platform-owned (seeded),
  set = custom, visible and editable only inside that account.
* Names are unique among platform rows and within one account, so two
  accounts can each have a "qa" role.
* accounts.owner_user_id: the user who created the account. Backfilled with
  the earliest member holding the "owner" role.
"""

from alembic import op
import sqlalchemy as sa

revision = '0014_account_roles_owner'
down_revision = '0013_api_methods_search'
branch_labels = None
depends_on = None


def upgrade() -> None:
    for t in ('roles', 'permissions'):
        op.add_column(t, sa.Column('account_id', sa.Integer(),
                                   sa.ForeignKey('accounts.id', ondelete='CASCADE'), nullable=True))
        op.create_index(f'ix_{t}_account_id', t, ['account_id'])
        op.drop_index(f'ix_{t}_name', table_name=t)
        op.create_index(f'ix_{t}_name', t, ['name'])
        op.create_index(f'uq_{t}_platform_name', t, ['name'], unique=True,
                        postgresql_where=sa.text('account_id IS NULL'))
        op.create_index(f'uq_{t}_account_name', t, ['account_id', 'name'], unique=True,
                        postgresql_where=sa.text('account_id IS NOT NULL'))

    op.add_column('accounts', sa.Column('owner_user_id', sa.Integer(), nullable=True))
    op.create_index('ix_accounts_owner_user_id', 'accounts', ['owner_user_id'])
    op.execute("""
        UPDATE accounts a SET owner_user_id = (
            SELECT min(u.id) FROM users u
            WHERE u.account_id = a.id AND (',' || u.roles || ',') LIKE '%,owner,%'
        ) WHERE owner_user_id IS NULL
    """)


def downgrade() -> None:
    op.drop_index('ix_accounts_owner_user_id', table_name='accounts')
    op.drop_column('accounts', 'owner_user_id')
    for t in ('roles', 'permissions'):
        op.drop_index(f'uq_{t}_account_name', table_name=t)
        op.drop_index(f'uq_{t}_platform_name', table_name=t)
        op.drop_index(f'ix_{t}_name', table_name=t)
        op.create_index(f'ix_{t}_name', t, ['name'], unique=True)
        op.drop_index(f'ix_{t}_account_id', table_name=t)
        op.drop_column(t, 'account_id')
