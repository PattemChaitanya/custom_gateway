import { useCallback, useEffect, useState } from "react";
import {
  Box,
  Button,
  Chip,
  IconButton,
  MenuItem,
  Paper,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import PersonRemoveIcon from "@mui/icons-material/PersonRemove";
import {
  addMember,
  listMembers,
  MEMBER_ROLES,
  removeMember,
  updateMemberRole,
  type AccountMember,
} from "../services/accounts";

import Notice from "./Notice";
const ROLE_HELP: Record<string, string> = {
  owner: "Root: everything in this account, including adding people",
  developer: "Create, edit and deploy APIs; create keys",
  editor: "Edit and deploy existing APIs",
  viewer: "Read only",
};

function errText(e: any, fallback: string) {
  return e?.response?.data?.detail || e?.message || fallback;
}

/**
 * People in an account. Anyone can see the list; only users allowed to
 * assign roles (the account's root/owner, or a superuser) can change it.
 */
export default function AccountMembers({
  accountId,
  canManage,
  selfId,
}: {
  accountId: number;
  canManage: boolean;
  selfId?: number;
}) {
  const [members, setMembers] = useState<AccountMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("developer");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setMembers(await listMembers(accountId));
    } catch (e) {
      setError(errText(e, "Couldn't load members"));
    }
  }, [accountId]);

  useEffect(() => {
    load();
  }, [load]);

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      setNotice(done);
      await load();
    } catch (e) {
      setError(errText(e, "That didn't work"));
    } finally {
      setBusy(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const addr = email.trim();
    if (!addr) return;
    await run(() => addMember(accountId, addr, role), `${addr} added as ${role}.`);
    setEmail("");
  }

  return (
    <Paper variant="outlined" sx={{ p: 2.5, mt: 3 }}>
      <Typography variant="h6" fontWeight={700}>
        Members
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Only these people can see this account's APIs, keys, secrets and
        connectors.
        {canManage &&
          " To add someone, they first sign up with “root user” unticked, then you add them here by email."}
      </Typography>

      <Notice show={error} severity="error" sx={{ mb: 2 }}>{error}</Notice>
      <Notice show={notice} severity="success" sx={{ mb: 2 }}>{notice}</Notice>

      {canManage && (
        <Box
          component="form"
          onSubmit={handleAdd}
          sx={{ display: "flex", gap: 1, flexWrap: "wrap", mb: 2 }}
        >
          <TextField
            size="small"
            label="Email of the person to add"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            sx={{ flex: "1 1 240px" }}
          />
          <Select
            size="small"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            sx={{ minWidth: 130 }}
            inputProps={{ "aria-label": "Role for the new member" }}
          >
            {MEMBER_ROLES.map((r) => (
              <MenuItem key={r} value={r}>
                {r}
              </MenuItem>
            ))}
          </Select>
          <Button type="submit" variant="contained" disabled={busy || !email.trim()}>
            Add member
          </Button>
        </Box>
      )}

      <Box sx={{ overflowX: "auto" }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Email</TableCell>
              <TableCell>Role</TableCell>
              {canManage && <TableCell align="right">Remove</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {members === null ? (
              <TableRow>
                <TableCell colSpan={3}>Loading…</TableCell>
              </TableRow>
            ) : (
              members.map((m) => {
                const isSelf = m.id === selfId;
                return (
                  <TableRow key={m.id}>
                    <TableCell sx={{ overflowWrap: "anywhere" }}>
                      {m.email}
                      {m.is_root && (
                        <Tooltip title="Created this account. Nobody, including them, can remove them or change their owner role.">
                          <Chip size="small" color="warning" label="root" sx={{ ml: 1 }} />
                        </Tooltip>
                      )}
                      {isSelf && <Chip size="small" label="you" sx={{ ml: 1 }} />}
                    </TableCell>
                    <TableCell>
                      {canManage && !isSelf && !m.is_root ? (
                        <Tooltip title={ROLE_HELP[m.role ?? ""] ?? ""} placement="left">
                          <Select
                            size="small"
                            value={m.role ?? ""}
                            disabled={busy}
                            onChange={(e) =>
                              run(
                                () => updateMemberRole(accountId, m.id, e.target.value),
                                `${m.email} is now ${e.target.value}.`,
                              )
                            }
                            inputProps={{ "aria-label": `Role of ${m.email}` }}
                          >
                            {[...MEMBER_ROLES, ...(m.role && !(MEMBER_ROLES as readonly string[]).includes(m.role) ? [m.role] : [])].map((r) => (
                              <MenuItem key={r} value={r}>
                                {r}
                              </MenuItem>
                            ))}
                          </Select>
                        </Tooltip>
                      ) : (
                        <Tooltip title={ROLE_HELP[m.role ?? ""] ?? ""}>
                          <Chip
                            size="small"
                            label={(m.roles?.length ? m.roles.join(", ") : m.role) ?? "none"}
                            color={m.role === "owner" ? "primary" : "default"}
                          />
                        </Tooltip>
                      )}
                    </TableCell>
                    {canManage && (
                      <TableCell align="right">
                        {m.is_root ? (
                          <Tooltip title="The account root can't be removed">
                            <span>
                              <IconButton size="small" disabled aria-label={`${m.email} can't be removed`}>
                                <PersonRemoveIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                        ) : !isSelf && (
                          <Tooltip title="Remove from this account">
                            <IconButton
                              size="small"
                              disabled={busy}
                              aria-label={`Remove ${m.email}`}
                              onClick={() => {
                                if (window.confirm(`Remove ${m.email} from this account? They keep their sign-in but lose access.`))
                                  run(() => removeMember(accountId, m.id), `${m.email} removed.`);
                              }}
                            >
                              <PersonRemoveIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Box>
    </Paper>
  );
}
