import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormHelperText,
  InputLabel,
  LinearProgress,
  ListItemText,
  ListSubheader,
  MenuItem,
  OutlinedInput,
  Select,
  Typography,
} from "@mui/material";
import authorizersService, { type Role } from "../../services/authorizers";
import type { User } from "../../services/users";

/** Platform roles an account member may hand out (backend: ASSIGNABLE_ROLES). */
export const ASSIGNABLE_PLATFORM_ROLES = ["owner", "developer", "editor", "viewer"];
const ROOT_ROLE = "owner";

interface Props {
  open: boolean;
  user: User | null;
  roles: Role[];
  isSuperuser: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}

/**
 * Pick any number of roles for a user. Opens with the user's current roles
 * selected; saving replaces their roles with exactly the selection.
 */
const AssignRoleDialog: React.FC<Props> = ({ open, user, roles, isSuperuser, onClose, onSaved }) => {
  const [selected, setSelected] = useState<number[]>([]);
  const [initial, setInitial] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load the user's current roles each time the dialog opens
  useEffect(() => {
    if (!open || !user) return;
    let live = true;
    setLoading(true);
    setError(null);
    authorizersService
      .getUserRoles(user.id)
      .then((rs) => {
        if (!live) return;
        const ids = rs.map((r) => r.id);
        setSelected(ids);
        setInitial(ids);
      })
      .catch((e) => live && setError(e?.response?.data?.detail || "Couldn't load this user's roles"))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [open, user]);

  const ownerRole = roles.find((r) => r.name === ROOT_ROLE && r.scope !== "custom");
  const lockedId = user?.is_root ? ownerRole?.id : undefined;

  const canAssign = (r: Role) =>
    isSuperuser || r.scope === "custom" || ASSIGNABLE_PLATFORM_ROLES.includes(r.name);

  const platform = roles.filter((r) => r.scope !== "custom");
  const custom = roles.filter((r) => r.scope === "custom");
  const byId = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  const changed =
    selected.length !== initial.length || selected.some((id) => !initial.includes(id));

  const handleChange = (ids: number[]) => {
    // The account root always keeps the owner role
    if (lockedId !== undefined && !ids.includes(lockedId)) ids = [lockedId, ...ids];
    setSelected(ids);
  };

  const handleSave = async () => {
    if (!user) return;
    if (selected.length === 0) {
      setError("Pick at least one role");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await authorizersService.setUserRoles(user.id, selected);
      onSaved(`${user.email} now has: ${saved.map((r) => r.name).join(", ")}`);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to save roles");
    } finally {
      setSaving(false);
    }
  };

  const option = (r: Role) => {
    const locked = r.id === lockedId;
    const allowed = canAssign(r);
    return (
      <MenuItem key={r.id} value={r.id} disabled={locked || !allowed} dense>
        <Checkbox size="small" checked={selected.includes(r.id)} sx={{ py: 0 }} />
        <ListItemText
          primary={r.name}
          secondary={
            locked
              ? "Account root: always keeps this role"
              : !allowed
                ? "Only the platform team can give this role"
                : r.description || `${r.permissions.length} permissions`
          }
        />
      </MenuItem>
    );
  };

  // Select can't take Fragments, so build a flat list of children
  const items: React.ReactNode[] = [
    <ListSubheader key="h-platform">Platform roles</ListSubheader>,
    ...platform.map(option),
  ];
  if (custom.length) {
    items.push(<ListSubheader key="h-custom">Custom roles (this account)</ListSubheader>, ...custom.map(option));
  }

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Roles for {user?.email}</DialogTitle>
      {loading && <LinearProgress />}
      <DialogContent>
        <Box sx={{ pt: 1 }}>
          <FormControl fullWidth disabled={loading}>
            <InputLabel id="assign-roles-label">Roles</InputLabel>
            <Select<number[]>
              labelId="assign-roles-label"
              multiple
              value={selected}
              onChange={(e) => handleChange(e.target.value as number[])}
              input={<OutlinedInput label="Roles" />}
              renderValue={(ids) => (
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                  {ids.map((id) => {
                    const r = byId.get(id);
                    return (
                      <Chip
                        key={id}
                        size="small"
                        label={r?.name ?? `#${id}`}
                        color={r?.scope === "custom" ? "secondary" : "primary"}
                      />
                    );
                  })}
                </Box>
              )}
              MenuProps={{ PaperProps: { sx: { maxHeight: 420 } } }}
            >
              {items}
            </Select>
            <FormHelperText>
              Their current roles are ticked. Saving replaces them with exactly what is ticked.
            </FormHelperText>
          </FormControl>
          {user?.is_root && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              {user.email} created this account, so they always keep the owner role. You can add more roles.
            </Typography>
          )}
          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={handleSave} variant="contained" disabled={saving || loading || !changed}>
          {saving ? "Saving…" : "Save roles"}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AssignRoleDialog;
