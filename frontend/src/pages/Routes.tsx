import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  InputAdornment,
  LinearProgress,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  Clear as ClearIcon,
  Delete as DeleteIcon,
  Edit as EditIcon,
  Search as SearchIcon,
} from "@mui/icons-material";
import { listAPIs, deleteAPI, type APIItem } from "../services/apis";
import { invalidateCacheByPrefix } from "../hooks/useQueryCache";
import useDebouncedValue from "../hooks/useDebouncedValue";
import { TableSkeleton } from "../components/Skeletons";

import Notice from "../components/Notice";
const COLUMNS = 7; // checkbox, API, Description, Version, Status, Methods, Details

// Methods defined in the designer (config.routes), e.g. "GET /users"
const getMethods = (api: APIItem): string[] => {
  const r = api.config?.routes;
  if (!Array.isArray(r)) return [];
  return r.map((x: any) => `${x.method || "GET"} ${x.path || "/"}`);
};

const statusColor = (s?: string) =>
  s === "active" ? "success" : s === "deprecated" ? "error" : "default";

export default function Routes() {
  const navigate = useNavigate();

  // Search runs on the server once typing pauses for 300 ms
  const [searchTerm, setSearchTerm] = useState("");
  const q = useDebouncedValue(searchTerm.trim(), 300);

  const [apis, setApis] = useState<APIItem[]>([]);
  const [firstLoad, setFirstLoad] = useState(true);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only the newest request may update the list (older ones are aborted)
  const inFlight = useRef<AbortController | null>(null);
  const load = useCallback(async (query: string) => {
    inFlight.current?.abort();
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    setSearching(true);
    try {
      const rows = await listAPIs(query, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setApis(rows);
      setError(null);
    } catch (e: any) {
      if (ctrl.signal.aborted || e?.code === "ERR_CANCELED") return;
      setError(e?.response?.data?.detail || e?.message || String(e));
    } finally {
      if (inFlight.current === ctrl) {
        setSearching(false);
        setFirstLoad(false);
      }
    }
  }, []);

  useEffect(() => {
    load(q);
  }, [q, load]);
  useEffect(() => () => inFlight.current?.abort(), []);

  // ── Selection ─────────────────────────────────────────────────────────────
  const [selected, setSelected] = useState<Set<number>>(new Set());
  // Drop selections that the current search no longer shows
  useEffect(() => {
    setSelected((prev) => {
      const visible = new Set(apis.map((a) => a.id));
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [apis]);

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const allSelected = apis.length > 0 && selected.size === apis.length;
  const someSelected = selected.size > 0 && !allSelected;
  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(apis.map((a) => a.id)));

  const selectedApis = useMemo(
    () => apis.filter((a) => selected.has(a.id)),
    [apis, selected],
  );
  const canEdit = selected.size === 1;
  const canDelete = selected.size >= 1;

  // ── Actions ───────────────────────────────────────────────────────────────
  const handleEdit = () => {
    if (canEdit) navigate(`/apis/${selectedApis[0].id}/edit`);
  };

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  async function handleDeleteConfirmed() {
    setDeleting(true);
    const targets = selectedApis;
    const results = await Promise.allSettled(targets.map((a) => deleteAPI(a.id)));
    const failed = targets.filter((_, i) => results[i].status === "rejected");
    setDeleting(false);
    setConfirmOpen(false);
    setSelected(new Set(failed.map((a) => a.id)));
    setNotice(
      failed.length
        ? {
            kind: "error",
            text: `Couldn't delete ${failed.map((a) => a.name).join(", ")}. ${
              targets.length - failed.length
            } of ${targets.length} deleted.`,
          }
        : {
            kind: "success",
            text: `Deleted ${targets.length} API${targets.length > 1 ? "s" : ""}.`,
          },
    );
    invalidateCacheByPrefix("api");
    load(q);
  }

  const editTip = canEdit
    ? `Edit ${selectedApis[0]?.name}`
    : selected.size === 0
      ? "Select one API to edit"
      : "Select only one API to edit";
  const deleteTip = canDelete
    ? `Delete ${selected.size} selected`
    : "Select one or more APIs to delete";

  return (
    <Container maxWidth="xl" sx={{ py: 4 }}>
      {/* Title, then: search · edit · delete · create */}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 2,
          flexWrap: "wrap",
          mb: 2,
        }}
      >
        <Typography variant="h4">APIs</Typography>
        <Box
          role="toolbar"
          aria-label="API actions"
          sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}
        >
          <TextField
            placeholder="Search name, version, status, method"
            size="small"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setSearchTerm("")}
            inputProps={{ "aria-label": "Search APIs" }}
            sx={{ width: { xs: "100%", sm: 300 } }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
              endAdornment: searchTerm ? (
                <InputAdornment position="end">
                  <IconButton size="small" aria-label="Clear search" onClick={() => setSearchTerm("")}>
                    <ClearIcon fontSize="small" />
                  </IconButton>
                </InputAdornment>
              ) : undefined,
            }}
          />
          <Tooltip title={editTip}>
            {/* span: a disabled button can't show a tooltip by itself */}
            <span>
              <IconButton
                aria-label={editTip}
                onClick={handleEdit}
                disabled={!canEdit}
                color="warning"
                sx={{ border: 1, borderColor: canEdit ? "warning.main" : "divider", borderRadius: 1 }}
              >
                <EditIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={deleteTip}>
            <span>
              <IconButton
                aria-label={deleteTip}
                onClick={() => setConfirmOpen(true)}
                disabled={!canDelete}
                color="error"
                sx={{ border: 1, borderColor: canDelete ? "error.main" : "divider", borderRadius: 1 }}
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Button variant="contained" color="primary" onClick={() => navigate("/apis/create")}>
            Create API
          </Button>
        </Box>
      </Box>

      <Notice show={notice} severity={notice?.kind} onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice?.text}
        </Notice>

      {firstLoad ? (
        <TableSkeleton columns={COLUMNS} rows={5} />
      ) : error ? (
        <Alert severity="error">Error: {error}</Alert>
      ) : (
        <TableContainer sx={{ bgcolor: "background.paper", position: "relative" }}>
          {/* thin bar while a search is running; keeps the old rows visible */}
          <LinearProgress
            sx={{ position: "absolute", top: 0, left: 0, right: 0, visibility: searching ? "visible" : "hidden" }}
          />
          <Table>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox">
                  <Checkbox
                    checked={allSelected}
                    indeterminate={someSelected}
                    onChange={toggleAll}
                    disabled={apis.length === 0}
                    inputProps={{ "aria-label": "Select all APIs" }}
                  />
                </TableCell>
                <TableCell>API</TableCell>
                <TableCell>Description</TableCell>
                <TableCell>Version</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Methods</TableCell>
                <TableCell align="right">Details</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {apis.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={COLUMNS} align="center">
                    <Typography variant="h6" sx={{ py: 4 }}>
                      {q ? `No APIs match "${q}"` : "No APIs yet"}
                    </Typography>
                  </TableCell>
                </TableRow>
              ) : (
                apis.map((api) => {
                  const isSel = selected.has(api.id);
                  const m = getMethods(api);
                  return (
                    <TableRow
                      key={api.id}
                      hover
                      selected={isSel}
                      onClick={() => toggle(api.id)}
                      aria-selected={isSel}
                      sx={{ cursor: "pointer" }}
                    >
                      <TableCell padding="checkbox">
                        <Checkbox
                          checked={isSel}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggle(api.id)}
                          inputProps={{ "aria-label": `Select ${api.name}` }}
                        />
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600 }}>{api.name}</TableCell>
                      <TableCell sx={{ maxWidth: 320 }}>
                        <Typography
                          variant="body2"
                          color={api.description ? "text.primary" : "text.secondary"}
                          noWrap
                          title={api.description || undefined}
                        >
                          {api.description || "—"}
                        </Typography>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: "nowrap" }}>{api.version}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={api.status ?? "draft"}
                          color={statusColor(api.status)}
                          variant={api.status === "active" ? "filled" : "outlined"}
                        />
                      </TableCell>
                      <TableCell>
                        {m.length === 0 ? (
                          <Typography variant="body2" color="text.secondary">
                            None yet
                          </Typography>
                        ) : (
                          <Typography variant="body2" title={m.join("\n")}>
                            {m.slice(0, 2).join(", ")}
                            {m.length > 2 ? ` +${m.length - 2} more` : ""}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right">
                        <Button
                          variant="outlined"
                          size="small"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/apis/${api.id}`);
                          }}
                        >
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Box sx={{ mt: 2, display: "flex", gap: 2 }}>
        <Typography variant="body2">
          {apis.length} API{apis.length === 1 ? "" : "s"}
          {q ? ` matching "${q}"` : ""}
        </Typography>
        {selected.size > 0 && (
          <Typography variant="body2" color="primary">
            {selected.size} selected
          </Typography>
        )}
      </Box>

      <Dialog open={confirmOpen} onClose={() => !deleting && setConfirmOpen(false)}>
        <DialogTitle>
          Delete {selectedApis.length} API{selectedApis.length > 1 ? "s" : ""}?
        </DialogTitle>
        <DialogContent>
          <DialogContentText component="div">
            This also removes their deployments, policies, rate limits and
            schemas. It can't be undone.
            <Box component="ul" sx={{ mt: 1, mb: 0, pl: 3 }}>
              {selectedApis.map((a) => (
                <li key={a.id}>
                  {a.name} v{a.version}
                </li>
              ))}
            </Box>
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)} disabled={deleting}>
            Cancel
          </Button>
          <Button color="error" variant="contained" onClick={handleDeleteConfirmed} disabled={deleting}>
            {deleting ? "Deleting…" : "Delete"}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
