import React from "react";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Button,
  Box,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  ListItemText,
  ListSubheader,
  OutlinedInput,
  Chip,
} from "@mui/material";
import type { SelectChangeEvent } from "@mui/material";
import type {
  CreateRoleRequest,
  Role,
  Permission,
} from "../../services/authorizers";

interface RoleDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: () => void;
  editingRole: Role | null;
  formData: CreateRoleRequest;
  onFormDataChange: (data: CreateRoleRequest) => void;
  permissions: Permission[];
  /** Permission names the user may put on a role; null = any (superuser) */
  grantable: Set<string> | null;
}

const RoleDialog: React.FC<RoleDialogProps> = React.memo(
  ({
    open,
    onClose,
    onSubmit,
    editingRole,
    formData,
    onFormDataChange,
    permissions,
    grantable,
  }) => {
    const [touched, setTouched] = React.useState(false);
    React.useEffect(() => {
      if (open) setTouched(false);
    }, [open]);
    const isPlatform = editingRole ? editingRole.scope !== "custom" : grantable === null;
    const nameError = !formData.name.trim()
      ? "Name is required"
      : !/^[A-Za-z0-9][A-Za-z0-9 _.\-]*$/.test(formData.name.trim())
        ? "Start with a letter or digit; letters, digits, space, _ . - only"
        : "";
    const option = (permission: Permission) => {
      const blocked = grantable !== null && !grantable.has(permission.name)
        && !(formData.permissions || []).includes(permission.name);
      return (
        <MenuItem key={permission.id} value={permission.name} disabled={blocked} dense>
          <ListItemText
            primary={permission.name}
            secondary={blocked ? "You don't have this permission, so you can't grant it" : permission.description}
          />
        </MenuItem>
      );
    };
    const items: React.ReactNode[] = [
      <ListSubheader key="h-p">Platform permissions</ListSubheader>,
      ...permissions.filter((p) => p.scope !== "custom").map(option),
    ];
    const customPerms = permissions.filter((p) => p.scope === "custom");
    if (customPerms.length) {
      items.push(<ListSubheader key="h-c">Custom permissions (this account)</ListSubheader>, ...customPerms.map(option));
    }
    const handlePermissionsChange = (event: SelectChangeEvent<string[]>) => {
      const {
        target: { value },
      } = event;
      onFormDataChange({
        ...formData,
        permissions: typeof value === "string" ? value.split(",") : value,
      });
    };

    return (
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle>
          {editingRole ? `Edit ${isPlatform ? "platform" : "custom"} role` : `Create ${isPlatform ? "platform" : "custom"} role`}
        </DialogTitle>
        <DialogContent>
          <Box sx={{ pt: 2, display: "flex", flexDirection: "column", gap: 2 }}>
            <TextField
              label="Name"
              fullWidth
              value={formData.name}
              onChange={(e) =>
                onFormDataChange({ ...formData, name: e.target.value })
              }
              required
              disabled={!!editingRole && isPlatform}
              error={touched && !!nameError}
              helperText={
                (touched && nameError) ||
                (editingRole && isPlatform
                  ? "Platform roles can't be renamed"
                  : isPlatform
                    ? "Shared by every account"
                    : "Belongs to your account only")
              }
              inputProps={{ maxLength: 100 }}
            />

            <TextField
              label="Description"
              fullWidth
              multiline
              rows={2}
              value={formData.description}
              onChange={(e) =>
                onFormDataChange({ ...formData, description: e.target.value })
              }
            />

            <FormControl fullWidth>
              <InputLabel id="role-perms-label">Permissions</InputLabel>
              <Select
                labelId="role-perms-label"
                MenuProps={{ PaperProps: { sx: { maxHeight: 420 } } }}
                multiple
                value={formData.permissions || []}
                onChange={handlePermissionsChange}
                input={<OutlinedInput label="Permissions" />}
                renderValue={(selected) => (
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                    {selected.map((value) => (
                      <Chip key={value} label={value} size="small" />
                    ))}
                  </Box>
                )}
              >
                {items}
              </Select>
            </FormControl>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              setTouched(true);
              if (!nameError) onSubmit();
            }}
            variant="contained"
          >
            {editingRole ? "Update" : "Create"}
          </Button>
        </DialogActions>
      </Dialog>
    );
  },
);

RoleDialog.displayName = "RoleDialog";

export default RoleDialog;
