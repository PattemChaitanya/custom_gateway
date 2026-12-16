import React from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from "@mui/material";
import type { CreatePermissionRequest } from "../../services/authorizers";

const ACTIONS = ["create", "read", "update", "delete", "list", "execute", "export"];
const RESOURCES = ["api", "user", "key", "secret", "connector", "role", "report"];
const PART = /^[a-z0-9_-]+$/;

interface PermissionDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: () => void;
  formData: CreatePermissionRequest;
  onFormDataChange: (data: CreatePermissionRequest) => void;
  /** Platform permission (superuser without an account) or custom for the account */
  isPlatform: boolean;
}

/** The name is always "resource:action", which is what roles and checks use. */
export const permissionName = (d: CreatePermissionRequest) =>
  `${(d.resource || "").trim().toLowerCase()}:${(d.action || "").trim().toLowerCase()}`;

export const permissionErrors = (d: CreatePermissionRequest) => {
  const r = (d.resource || "").trim().toLowerCase();
  const a = (d.action || "").trim().toLowerCase();
  return {
    resource: !r ? "Resource is required" : !PART.test(r) ? "Lowercase letters, digits, - and _ only" : "",
    action: !a ? "Action is required" : !PART.test(a) ? "Lowercase letters, digits, - and _ only" : "",
  };
};

const PermissionDialog: React.FC<PermissionDialogProps> = React.memo(
  ({ open, onClose, onSubmit, formData, onFormDataChange, isPlatform }) => {
    const [touched, setTouched] = React.useState(false);
    React.useEffect(() => {
      if (open) setTouched(false);
    }, [open]);
    const errs = permissionErrors(formData);
    const invalid = !!(errs.resource || errs.action);
    const show = (k: "resource" | "action") => (touched ? errs[k] : "");

    const set = (patch: Partial<CreatePermissionRequest>) => {
      const next = { ...formData, ...patch };
      onFormDataChange({ ...next, name: permissionName(next) });
    };

    return (
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle>Create {isPlatform ? "platform" : "custom"} permission</DialogTitle>
        <DialogContent>
          <Box sx={{ pt: 2, display: "flex", flexDirection: "column", gap: 2 }}>
            <Alert severity="info" variant="outlined">
              {isPlatform
                ? "Platform permissions are shared by every account."
                : "Custom permissions belong to your account only. Your own services can check them; the gateway's built-in checks use platform permissions."}
            </Alert>
            <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
              <Autocomplete
                freeSolo
                options={RESOURCES}
                value={formData.resource}
                onInputChange={(_, v) => set({ resource: v })}
                sx={{ flex: 1, minWidth: 180 }}
                renderInput={(p) => (
                  <TextField {...p} label="Resource" required error={!!show("resource")}
                    helperText={show("resource") || "What it protects, e.g. report"} />
                )}
              />
              <Autocomplete
                freeSolo
                options={ACTIONS}
                value={formData.action}
                onInputChange={(_, v) => set({ action: v })}
                sx={{ flex: 1, minWidth: 180 }}
                renderInput={(p) => (
                  <TextField {...p} label="Action" required error={!!show("action")}
                    helperText={show("action") || "What it allows, e.g. export"} />
                )}
              />
            </Box>
            <TextField
              label="Name"
              value={permissionName(formData)}
              InputProps={{ readOnly: true }}
              helperText="Made from resource and action; this is what roles list"
            />
            <TextField
              label="Description"
              fullWidth
              multiline
              rows={2}
              value={formData.description}
              onChange={(e) => onFormDataChange({ ...formData, description: e.target.value })}
              inputProps={{ maxLength: 500 }}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            onClick={() => {
              setTouched(true);
              if (!invalid) onSubmit();
            }}
            variant="contained"
          >
            Create
          </Button>
        </DialogActions>
      </Dialog>
    );
  },
);

PermissionDialog.displayName = "PermissionDialog";

export default PermissionDialog;
