import React, { useMemo, useState } from "react";
import {
  Box,
  Button,
  Card,
  Chip,
  IconButton,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  Tooltip,
  MenuItem,
  TextField,
} from "@mui/material";
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  PersonAdd as PersonAddIcon,
  Security as SecurityIcon,
} from "@mui/icons-material";
import authorizersService from "../services/authorizers";
import type {
  Role,
  CreateRoleRequest,
  Permission,
  CreatePermissionRequest,
} from "../services/authorizers";
import userService, {
  type User,
  type UserWithRoles,
  type UserUpdate,
} from "../services/users";
import {
  RoleDialog,
  PermissionDialog,
  UserEditDialog,
  UserDetailsDialog,
  AssignRoleDialog,
  ConfirmDeleteDialog,
} from "./Authorizers/index";
import { useQueryCache } from "../hooks/useQueryCache";
import { TableSkeleton } from "../components/Skeletons";
import useTabParam from "../hooks/useTabParam";
import { usePermissions } from "../hooks/usePermissions";
import { apiErrorText } from "./apiDetail/validation";
import { useAuthStore } from "../hooks/useAuth";
import type { Scope } from "../services/authorizers";

type ScopeFilter = "all" | Scope;
const SCOPE_OPTIONS: { value: ScopeFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "platform", label: "Platform owned" },
  { value: "custom", label: "Custom (this account)" },
];

const ScopeChip = ({ scope }: { scope?: Scope }) =>
  scope === "custom" ? (
    <Chip label="Custom" size="small" color="secondary" variant="outlined" />
  ) : (
    <Chip label="Platform" size="small" variant="outlined" />
  );

import Notice from "../components/Notice";
interface TabPanelProps {
  children?: React.ReactNode;
  index: number;
  value: number;
}

function TabPanel(props: TabPanelProps) {
  const { children, value, index, ...other } = props;

  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`tabpanel-${index}`}
      aria-labelledby={`tab-${index}`}
      {...other}
    >
      {value === index && <Box sx={{ p: 3 }}>{children}</Box>}
    </div>
  );
}

const AUTHORIZER_TABS = ["Roles", "Permissions", "Users"] as const;

const Authorizers: React.FC = () => {
  const [tabValue, setTabValue] = useTabParam(AUTHORIZER_TABS);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const { hasPermission, isSuperuser, getPermissions } = usePermissions();
  const accountId = useAuthStore((st) => st.profile?.account_id ?? null);
  const [roleScope, setRoleScope] = useState<ScopeFilter>("all");
  const [permScope, setPermScope] = useState<ScopeFilter>("all");

  // Cached queries per tab
  const {
    data: roles = [],
    loading: rolesLoading,
    error: rolesError,
    refetch: refetchRoles,
  } = useQueryCache<Role[]>("authorizer-roles", () =>
    authorizersService.listRoles(),
  );
  const {
    data: permissions = [],
    loading: permissionsLoading,
    error: permissionsError,
    refetch: refetchPermissions,
  } = useQueryCache<Permission[]>("authorizer-permissions", () =>
    authorizersService.listPermissions(),
  );
  const {
    data: users = [],
    loading: usersLoading,
    error: usersError,
    refetch: refetchUsers,
  } = useQueryCache<User[]>("authorizer-users", () => userService.listUsers());

  const fetchError = rolesError || permissionsError || usersError;
  const displayError = fetchError || error;

  const shownRoles = roleScope === "all" ? roles : roles.filter((r) => (r.scope ?? "platform") === roleScope);
  const shownPerms = permScope === "all" ? permissions : permissions.filter((p) => (p.scope ?? "platform") === permScope);
  // Superusers without an account create platform rows; everyone else custom ones
  const createsPlatform = isSuperuser && !accountId;
  const canEditRow = (scope?: Scope) => isSuperuser || scope === "custom";
  // What a role may grant: your own permissions plus your account's custom ones
  const grantable = useMemo(
    () =>
      isSuperuser
        ? null
        : new Set([...getPermissions(), ...permissions.filter((p) => p.scope === "custom").map((p) => p.name)]),
    [isSuperuser, getPermissions, permissions],
  );

  // Role dialog state
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [roleFormData, setRoleFormData] = useState<CreateRoleRequest>({
    name: "",
    description: "",
    permissions: [],
  });

  // Permission dialog state
  const [permissionDialogOpen, setPermissionDialogOpen] = useState(false);
  const [permissionFormData, setPermissionFormData] =
    useState<CreatePermissionRequest>({
      name: "",
      resource: "api",
      action: "read",
      description: "",
    });

  // User dialog states
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editFormData, setEditFormData] = useState<UserUpdate>({});
  const [detailsDialogOpen, setDetailsDialogOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserWithRoles | null>(null);
  const [assignUser, setAssignUser] = useState<User | null>(null);

  // Delete dialogs
  const [deleteRoleDialogOpen, setDeleteRoleDialogOpen] = useState(false);
  const [roleToDelete, setRoleToDelete] = useState<number | null>(null);
  const [deletePermissionDialogOpen, setDeletePermissionDialogOpen] =
    useState(false);
  const [permissionToDelete, setPermissionToDelete] = useState<number | null>(
    null,
  );
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [userToDelete, setUserToDelete] = useState<User | null>(null);

  // Role handlers
  const handleOpenRoleDialog = (role?: Role) => {
    if (role) {
      setEditingRole(role);
      setRoleFormData({
        name: role.name,
        description: role.description,
        permissions: role.permissions,
      });
    } else {
      setEditingRole(null);
      setRoleFormData({
        name: "",
        description: "",
        permissions: [],
      });
    }
    setRoleDialogOpen(true);
  };

  const handleCloseRoleDialog = () => {
    setRoleDialogOpen(false);
    setEditingRole(null);
  };

  const handleSubmitRole = async () => {
    try {
      if (editingRole) {
        await authorizersService.updateRole(editingRole.id, roleFormData);
        setSuccess("Role updated successfully");
      } else {
        await authorizersService.createRole(roleFormData);
        setSuccess("Role created successfully");
      }

      handleCloseRoleDialog();
      refetchRoles();
    } catch (err: any) {
      setError(apiErrorText(err) || "Failed to save role");
    }
  };

  const handleDeleteRole = async () => {
    if (!roleToDelete) return;

    try {
      await authorizersService.deleteRole(roleToDelete);
      setSuccess("Role deleted successfully");
      setDeleteRoleDialogOpen(false);
      setRoleToDelete(null);
      refetchRoles();
    } catch (err: any) {
      setError(apiErrorText(err) || "Failed to delete role");
    }
  };

  // Permission handlers
  const handleOpenPermissionDialog = () => {
    setPermissionFormData({
      name: "",
      resource: "",
      action: "",
      description: "",
    });
    setPermissionDialogOpen(true);
  };

  const handleClosePermissionDialog = () => {
    setPermissionDialogOpen(false);
  };

  const handleSubmitPermission = async () => {
    try {
      await authorizersService.createPermission(permissionFormData);
      setSuccess("Permission created successfully");

      handleClosePermissionDialog();
      refetchPermissions();
    } catch (err: any) {
      setError(apiErrorText(err) || "Failed to create permission");
    }
  };

  const handleDeletePermission = async () => {
    if (!permissionToDelete) return;

    try {
      await authorizersService.deletePermission(permissionToDelete);
      setSuccess("Permission deleted successfully");
      setDeletePermissionDialogOpen(false);
      setPermissionToDelete(null);
      refetchPermissions();
    } catch (err: any) {
      setError(apiErrorText(err) || "Failed to delete permission");
    }
  };

  // User handlers
  const handleViewDetails = async (user: User) => {
    try {
      const detailedUser = await userService.getUser(user.id);
      setSelectedUser(detailedUser);
      setDetailsDialogOpen(true);
    } catch (err: any) {
      setError(apiErrorText(err) || "Failed to load user details");
    }
  };

  const handleOpenEditDialog = (user: User) => {
    setEditingUser(user);
    setEditFormData({
      email: user.email,
      is_active: user.is_active,
      ...(isSuperuser ? { is_superuser: user.is_superuser } : {}),
    });
    setEditDialogOpen(true);
  };

  const handleCloseEditDialog = () => {
    setEditDialogOpen(false);
    setEditingUser(null);
    setEditFormData({});
  };

  const handleSubmitEdit = async () => {
    if (!editingUser) return;

    try {
      await userService.updateUser(editingUser.id, editFormData);
      setSuccess("User updated successfully");
      handleCloseEditDialog();
      refetchUsers();
    } catch (err: any) {
      setError(apiErrorText(err) || "Failed to update user");
    }
  };

  const handleDeleteUser = async () => {
    if (!userToDelete) return;

    try {
      await userService.deleteUser(userToDelete.id);
      setSuccess("User deleted successfully");
      setDeleteDialogOpen(false);
      setUserToDelete(null);
      refetchUsers();
    } catch (err: any) {
      setError(apiErrorText(err) || "Failed to delete user");
    }
  };

  return (
    <Box sx={{ p: 3 }}>
      <Box
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          mb: 3,
        }}
      >
        <Typography variant="h4">Authorizers</Typography>
        {tabValue < 2 && (
          <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
            <TextField
              select
              size="small"
              label="Show"
              value={tabValue === 0 ? roleScope : permScope}
              onChange={(e) =>
                (tabValue === 0 ? setRoleScope : setPermScope)(e.target.value as ScopeFilter)
              }
              sx={{ minWidth: 200 }}
              inputProps={{ "aria-label": `Filter ${tabValue === 0 ? "roles" : "permissions"} by owner` }}
            >
              {SCOPE_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {o.label}
                </MenuItem>
              ))}
            </TextField>
            {hasPermission("role:create") && (
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                onClick={() => (tabValue === 0 ? handleOpenRoleDialog() : handleOpenPermissionDialog())}
              >
                Add {tabValue === 0 ? "Role" : "Permission"}
              </Button>
            )}
          </Box>
        )}
      </Box>

      <Notice show={displayError} severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {displayError}
        </Notice>

      <Notice show={success}
          severity="success"
          sx={{ mb: 2 }}
          onClose={() => setSuccess(null)}
        >
          {success}
        </Notice>

      <Card>
        <Tabs
          value={tabValue}
          onChange={(_, newValue) => setTabValue(newValue)}
        >
          {AUTHORIZER_TABS.map((label) => (
            <Tab key={label} label={label} />
          ))}
        </Tabs>

        {/* Roles Tab */}
        <TabPanel value={tabValue} index={0}>
          {rolesLoading ? (
            <TableSkeleton columns={5} rows={3} />
          ) : (
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>Name</TableCell>
                    <TableCell>Owner</TableCell>
                    <TableCell>Description</TableCell>
                    <TableCell>Permissions</TableCell>
                    <TableCell>Created</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shownRoles.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} align="center">
                        <Typography color="textSecondary">
                          {roleScope === "custom" ? "No custom roles yet" : "No roles found"}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    shownRoles.map((role) => (
                      <TableRow key={role.id}>
                        <TableCell sx={{ fontWeight: 600 }}>{role.name}</TableCell>
                        <TableCell><ScopeChip scope={role.scope} /></TableCell>
                        <TableCell>{role.description || "-"}</TableCell>
                        <TableCell>
                          <Box
                            sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}
                          >
                            {role.permissions.slice(0, 3).map((perm, idx) => (
                              <Chip key={idx} label={perm} size="small" />
                            ))}
                            {role.permissions.length > 3 && (
                              <Chip
                                label={`+${role.permissions.length - 3} more`}
                                size="small"
                              />
                            )}
                          </Box>
                        </TableCell>
                        <TableCell>
                          {new Date(role.created_at).toLocaleDateString()}
                        </TableCell>
                        <TableCell align="right">
                          <Tooltip title={canEditRow(role.scope) ? "Edit role" : "Platform roles are managed by the platform team"}>
                            <span>
                              <IconButton
                                size="small"
                                color="primary"
                                aria-label={`Edit role ${role.name}`}
                                disabled={!canEditRow(role.scope) || !hasPermission("role:update")}
                                onClick={() => handleOpenRoleDialog(role)}
                              >
                                <EditIcon />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <Tooltip title={canEditRow(role.scope) ? "Delete role" : "Platform roles are managed by the platform team"}>
                            <span>
                              <IconButton
                                size="small"
                                color="error"
                                aria-label={`Delete role ${role.name}`}
                                disabled={!canEditRow(role.scope) || !hasPermission("role:delete")}
                                onClick={() => {
                                  setRoleToDelete(role.id);
                                  setDeleteRoleDialogOpen(true);
                                }}
                              >
                                <DeleteIcon />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </TabPanel>

        {/* Permissions Tab */}
        <TabPanel value={tabValue} index={1}>
          {permissionsLoading ? (
            <TableSkeleton columns={6} rows={3} />
          ) : (
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>Name</TableCell>
                    <TableCell>Owner</TableCell>
                    <TableCell>Resource</TableCell>
                    <TableCell>Action</TableCell>
                    <TableCell>Description</TableCell>
                    <TableCell>Created</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shownPerms.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} align="center">
                        <Typography color="textSecondary">
                          {permScope === "custom" ? "No custom permissions yet" : "No permissions found"}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    shownPerms.map((permission) => (
                      <TableRow key={permission.id}>
                        <TableCell sx={{ fontWeight: 600 }}>{permission.name}</TableCell>
                        <TableCell><ScopeChip scope={permission.scope} /></TableCell>
                        <TableCell>
                          <Chip
                            label={permission.resource}
                            size="small"
                            color="primary"
                          />
                        </TableCell>
                        <TableCell>
                          <Chip
                            label={permission.action}
                            size="small"
                            color="secondary"
                          />
                        </TableCell>
                        <TableCell>{permission.description || "-"}</TableCell>
                        <TableCell>
                          {new Date(permission.created_at).toLocaleDateString()}
                        </TableCell>
                        <TableCell align="right">
                          <Tooltip title={canEditRow(permission.scope) ? "Delete permission" : "Platform permissions are managed by the platform team"}>
                            <span>
                              <IconButton
                                size="small"
                                color="error"
                                aria-label={`Delete permission ${permission.name}`}
                                disabled={!canEditRow(permission.scope) || !hasPermission("role:delete")}
                                onClick={() => {
                                  setPermissionToDelete(permission.id);
                                  setDeletePermissionDialogOpen(true);
                                }}
                              >
                                <DeleteIcon />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </TabPanel>

        {/* Users Tab */}
        <TabPanel value={tabValue} index={2}>
          {usersLoading ? (
            <TableSkeleton columns={5} rows={3} />
          ) : (
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>Email</TableCell>
                    <TableCell>Status</TableCell>
                    {isSuperuser && <TableCell>Superuser</TableCell>}
                    <TableCell>Roles</TableCell>
                    <TableCell>Created</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {users.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={isSuperuser ? 6 : 5} align="center">
                        <Typography color="textSecondary">
                          No users found
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    users.map((user) => (
                      <TableRow key={user.id}>
                        <TableCell>
                          {user.email}
                          {user.is_root && (
                            <Tooltip title="Created this account. Can't be removed, deactivated, deleted or lose the owner role.">
                              <Chip label="Root" size="small" color="warning" sx={{ ml: 1 }} />
                            </Tooltip>
                          )}
                        </TableCell>
                        <TableCell>
                          <Chip
                            label={user.is_active ? "Active" : "Inactive"}
                            color={user.is_active ? "success" : "default"}
                            size="small"
                          />
                        </TableCell>
                        {isSuperuser && (
                          <TableCell>
                            {user.is_superuser ? (
                              <Chip label="Yes" color="error" size="small" />
                            ) : (
                              <Chip label="No" variant="outlined" size="small" />
                            )}
                          </TableCell>
                        )}
                        <TableCell>
                          <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
                            {(user.roles || "").split(",").filter(Boolean).length === 0 ? (
                              <Chip label="No roles" size="small" variant="outlined" />
                            ) : (
                              (user.roles || "").split(",").filter(Boolean).map((r) => (
                                <Chip key={r} label={r} size="small" variant="outlined" />
                              ))
                            )}
                          </Box>
                        </TableCell>
                        <TableCell>
                          {user.created_at
                            ? new Date(user.created_at).toLocaleDateString()
                            : "-"}
                        </TableCell>
                        <TableCell align="right">
                          <Tooltip title="View Details">
                            <IconButton
                              size="small"
                              onClick={() => handleViewDetails(user)}
                            >
                              <SecurityIcon />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Edit User">
                            <IconButton
                              size="small"
                              color="primary"
                              onClick={() => handleOpenEditDialog(user)}
                            >
                              <EditIcon />
                            </IconButton>
                          </Tooltip>
                          {hasPermission("role:assign") && (
                            <Tooltip title="Roles">
                              <IconButton
                                size="small"
                                color="secondary"
                                aria-label={`Roles for ${user.email}`}
                                onClick={() => setAssignUser(user)}
                              >
                                <PersonAddIcon />
                              </IconButton>
                            </Tooltip>
                          )}
                          <Tooltip title={user.is_root ? "The account root can't be deleted" : "Delete User"}>
                            <span>
                              <IconButton
                                size="small"
                                color="error"
                                aria-label={`Delete ${user.email}`}
                                disabled={!!user.is_root}
                                onClick={() => {
                                  setUserToDelete(user);
                                  setDeleteDialogOpen(true);
                                }}
                              >
                                <DeleteIcon />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </TabPanel>
      </Card>

      {/* Role Create/Edit Dialog */}
      <RoleDialog
        open={roleDialogOpen}
        onClose={handleCloseRoleDialog}
        onSubmit={handleSubmitRole}
        editingRole={editingRole}
        formData={roleFormData}
        onFormDataChange={setRoleFormData}
        permissions={permissions}
        grantable={grantable}
      />

      {/* Permission Create Dialog */}
      <PermissionDialog
        open={permissionDialogOpen}
        onClose={handleClosePermissionDialog}
        onSubmit={handleSubmitPermission}
        formData={permissionFormData}
        onFormDataChange={setPermissionFormData}
        isPlatform={createsPlatform}
      />

      {/* User Edit Dialog */}
      <UserEditDialog
        open={editDialogOpen}
        onClose={handleCloseEditDialog}
        onSubmit={handleSubmitEdit}
        editingUser={editingUser}
        formData={editFormData}
        onFormDataChange={setEditFormData}
        canSetSuperuser={isSuperuser}
      />

      {/* User Details Dialog */}
      <UserDetailsDialog
        open={detailsDialogOpen}
        onClose={() => setDetailsDialogOpen(false)}
        user={selectedUser}
        showSuperuser={isSuperuser}
      />

      {/* Roles for a user (multi-select, current roles pre-ticked) */}
      <AssignRoleDialog
        open={!!assignUser}
        user={assignUser}
        roles={roles}
        isSuperuser={isSuperuser}
        onClose={() => setAssignUser(null)}
        onSaved={(msg) => {
          setAssignUser(null);
          setSuccess(msg);
          refetchUsers();
        }}
      />

      {/* Delete Role Confirmation */}
      <ConfirmDeleteDialog
        open={deleteRoleDialogOpen}
        onClose={() => setDeleteRoleDialogOpen(false)}
        onConfirm={handleDeleteRole}
        message="Are you sure you want to delete this role?"
      />

      {/* Delete Permission Confirmation */}
      <ConfirmDeleteDialog
        open={deletePermissionDialogOpen}
        onClose={() => setDeletePermissionDialogOpen(false)}
        onConfirm={handleDeletePermission}
        message="Are you sure you want to delete this permission?"
      />

      {/* Delete User Confirmation */}
      <ConfirmDeleteDialog
        open={deleteDialogOpen}
        onClose={() => setDeleteDialogOpen(false)}
        onConfirm={handleDeleteUser}
        message={`Are you sure you want to delete user ${userToDelete?.email}?`}
      />
    </Box>
  );
};

export default Authorizers;
