import { useState, useEffect, useMemo, useRef } from "react";
import { useParams } from "react-router-dom";
import { gatewayClient } from "../services/api";
import {
  getAPI,
  type APIItem,
  listDeployments,
  createDeployment,
  deleteDeployment,
  type APIDeployment,
  listAuthPolicies,
  createAuthPolicy,
  deleteAuthPolicy,
  type AuthPolicy,
  listRateLimits,
  createRateLimit,
  deleteRateLimit,
  type RateLimit,
  listSchemas,
  createSchema,
  deleteSchema,
  type ApiSchema,
  listBackendPools,
  createBackendPool,
  deleteBackendPool,
  patchBackendHealth,
  type BackendPool,
  updateAPIStatus,
  type APIStatus,
} from "../services/apis";
import { invalidateCache } from "../hooks/useQueryCache";
import { apiKeysService, type Environment } from "../services/apiKeys";
import {
  Container,
  Grid,
  Paper,
  Typography,
  Box,
  TextField,
  Select,
  MenuItem,
  Button,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Chip,
  Alert,
  Tabs,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  FormControl,
  InputLabel,
  Switch,
  Collapse,
  IconButton,
  Stepper,
  Step,
  StepLabel,
  FormHelperText,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import AddIcon from "@mui/icons-material/Add";
import { useQueryCache } from "../hooks/useQueryCache";
import useTabParam from "../hooks/useTabParam";
import { DetailPageSkeleton } from "../components/Skeletons";
import {
  type FieldErrors,
  AUTH_CONFIG_TEMPLATES,
  AUTH_TYPES,
  AUTH_TYPE_HELP,
  METHODS_WITH_BODY,
  POOL_ALGORITHMS,
  RATE_LIMIT_ALGORITHMS,
  RATE_LIMIT_KEY_TYPES,
  apiErrorText,
  fillPath,
  pathParams,
  validateAuthPolicy,
  validateBackendPool,
  validateDeployment,
  validateRateLimit,
  validateSchema,
  validateTest,
} from "./apiDetail/validation";

import Notice from "../components/Notice";
type Route = {
  path: string;
  method: string;
  auth?: string;
  integration?: any;
  requestBodyModel?: string;
  validation?: string;
};

const API_DETAIL_TABS = [
  "Overview",
  "Deployments",
  "Auth Policies",
  "Rate Limits",
  "Schemas",
  "Backend Pools",
] as const;

const SCHEMA_TEMPLATE =
  '{\n  "type": "object",\n  "required": ["title"],\n  "properties": {\n    "title": { "type": "string" }\n  }\n}';
const POOL_TEMPLATE =
  '[\n  { "url": "https://", "weight": 1, "healthy": true }\n]';

/** Card around a sub-resource tab. Defined at module level: a component
 * declared inside APIDetail is a new type every render, which remounted
 * the forms (losing focus) on every keystroke. */
function SubResourcePanel({ loading, children }: { loading: boolean; children: React.ReactNode }) {
  return (
    <Paper sx={{ p: 2, mt: 2 }} elevation={1}>
      {loading ? <Typography color="text.secondary">Loading…</Typography> : children}
    </Paper>
  );
}

function PanelHeader({
  title,
  addLabel = "Add",
  open,
  onToggle,
  limitNote,
}: {
  title: string;
  addLabel?: string;
  open: boolean;
  onToggle: () => void;
  /** Set when the API already has its one allowed item: replaces the Add button */
  limitNote?: string;
}) {
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1, gap: 1 }}>
      <Typography variant="h6">{title}</Typography>
      {limitNote && !open ? (
        <Typography variant="body2" color="text.secondary" sx={{ textAlign: "right" }}>
          {limitNote}
        </Typography>
      ) : (
        <Button startIcon={open ? undefined : <AddIcon />} size="small" onClick={onToggle}>
          {open ? "Close" : addLabel}
        </Button>
      )}
    </Box>
  );
}

function FormFooter({
  error,
  saving,
  onCreate,
  onCancel,
  createLabel,
}: {
  error?: string;
  saving: boolean;
  onCreate: () => void;
  onCancel: () => void;
  createLabel: string;
}) {
  return (
    <>
      {error && (
        <Alert severity="error" sx={{ mt: 1.5 }}>
          {error}
        </Alert>
      )}
      <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end", mt: 1.5 }}>
        <Button size="small" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button variant="contained" size="small" onClick={onCreate} disabled={saving}>
          {saving ? "Saving…" : createLabel}
        </Button>
      </Box>
    </>
  );
}

export default function APIDetail() {
  const params = useParams();
  const apiId = params.id ? Number(params.id) : null;

  const {
    data: apiData,
    loading,
    error,
  } = useQueryCache<APIItem>(`api-${apiId}`, () => getAPI(apiId!), {
    enabled: !!apiId,
  });

  const apiType = useMemo(() => {
    if (!apiData) return "rest";
    return apiData.config?._meta?.ui?.type || apiData.type || "rest";
  }, [apiData]);

  const routes = useMemo<Route[]>(() => {
    // No methods defined yet — show an empty list rather than a fake route
    if (!apiData?.config?.routes || !Array.isArray(apiData.config.routes)) {
      return [];
    }
    return apiData.config.routes.map((r: any) => ({
      path: r.path || r.resource || "/",
      method: r.method || "GET",
      auth: r.auth || "API Key",
      integration: r.integration,
      requestBodyModel: r.requestBodyModel || r.schema,
      validation: r.validation,
    }));
  }, [apiData]);

  const [selectedRoute, setSelectedRoute] = useState<Route | null>(null);
  const [activeTab, setActiveTab] = useTabParam(API_DETAIL_TABS);

  // Testing state
  const [method, setMethod] = useState("GET");
  const [path, setPath] = useState("/");
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [body, setBody] = useState("");
  const [testApiKey, setTestApiKey] = useState("");
  const [response, setResponse] = useState<string>("");
  const [latency, setLatency] = useState<number | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testErrors, setTestErrors] = useState<FieldErrors>({});
  // Environment slug sent as ?env=… so the gateway uses that deployment's URL
  const [testEnv, setTestEnv] = useState("");
  const [environments, setEnvironments] = useState<Environment[]>([]);

  // Lifecycle status, kept locally so deploy/undeploy/deprecate update it
  // without reloading the whole page.
  const [apiStatus, setApiStatus] = useState<APIStatus>("draft");
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  useEffect(() => {
    if (apiData?.status) setApiStatus(apiData.status);
  }, [apiData?.status]);

  // Re-read status after anything that can change it on the server
  async function refreshStatus() {
    if (!apiId) return;
    invalidateCache(`api-${apiId}`);
    invalidateCache("apis");
    try {
      const fresh = await getAPI(apiId);
      if (fresh.status) setApiStatus(fresh.status);
    } catch {
      /* keep the last known status */
    }
  }

  async function handleSetStatus(next: APIStatus) {
    if (!apiId) return;
    setStatusBusy(true);
    setStatusError(null);
    try {
      const res = await updateAPIStatus(apiId, next);
      setApiStatus(res.status);
      invalidateCache(`api-${apiId}`);
      invalidateCache("apis");
    } catch (err: any) {
      setStatusError(apiErrorText(err));
    } finally {
      setStatusBusy(false);
    }
  }

  // Sub-resource state
  const [subLoading, setSubLoading] = useState(false);
  const [deployments, setDeployments] = useState<APIDeployment[]>([]);
  const [authPolicies, setAuthPolicies] = useState<AuthPolicy[]>([]);
  const [rateLimits, setRateLimits] = useState<RateLimit[]>([]);
  const [schemas, setSchemas] = useState<ApiSchema[]>([]);
  const [backendPools, setBackendPools] = useState<BackendPool[]>([]);

  // ── Create forms ─────────────────────────────────────────────────────────
  // Each form: open flag, field values, field errors (+ "_form"), busy flag.
  // Every way out (Cancel, the toggle button, a successful save, switching
  // tabs) goes through resetForm, so a form always reopens empty.
  type FormKey = "deploy" | "auth" | "rate" | "schema" | "pool";
  const [openForm, setOpenForm] = useState<FormKey | null>(null);
  const [formErrors, setFormErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  // Deployment form
  const [dEnvId, setDEnvId] = useState("");
  const [dUrlOverride, setDUrlOverride] = useState("");
  const [dNotes, setDNotes] = useState("");

  // Auth policy form
  const [apName, setApName] = useState("");
  const [apType, setApType] = useState("apiKey");
  const [apConfig, setApConfig] = useState(AUTH_CONFIG_TEMPLATES.apiKey);

  // Rate limit form
  const [rlName, setRlName] = useState("");
  const [rlAlgo, setRlAlgo] = useState("fixed_window");
  const [rlLimit, setRlLimit] = useState("100");
  const [rlWindow, setRlWindow] = useState("60");
  const [rlKeyType, setRlKeyType] = useState("global");

  // Schema form
  const [scName, setScName] = useState("");
  const [scDef, setScDef] = useState(SCHEMA_TEMPLATE);

  // Backend pool form
  const [bpName, setBpName] = useState("");
  const [bpAlgo, setBpAlgo] = useState("round_robin");
  const [bpBackends, setBpBackends] = useState(POOL_TEMPLATE);

  function resetForm() {
    setOpenForm(null);
    setFormErrors({});
    setSaving(false);
    setDEnvId("");
    setDUrlOverride("");
    setDNotes("");
    setApName("");
    setApType("apiKey");
    setApConfig(AUTH_CONFIG_TEMPLATES.apiKey);
    setRlName("");
    setRlAlgo("fixed_window");
    setRlLimit("100");
    setRlWindow("60");
    setRlKeyType("global");
    setScName("");
    setScDef(SCHEMA_TEMPLATE);
    setBpName("");
    setBpAlgo("round_robin");
    setBpBackends(POOL_TEMPLATE);
  }

  function showForm(key: FormKey) {
    resetForm();
    if (key === "deploy") {
      // Pre-fill the backend URL from the designer, if one was set there
      const designerUrl = routes.find((r) => r.integration?.url)?.integration?.url;
      if (designerUrl) setDUrlOverride(designerUrl);
    }
    setOpenForm(key);
  }

  const toggleForm = (key: FormKey) =>
    openForm === key ? resetForm() : showForm(key);

  // Clears one field's error as soon as the user edits it
  const clearErr = (field: string) =>
    setFormErrors((e) => {
      if (!(field in e) && !e._form) return e;
      const { [field]: _gone, _form: _f, ...rest } = e;
      return rest;
    });

  // Switching tabs closes and empties whatever form was open. A form asked
  // for from another tab (the "Deploy" buttons) opens after the switch.
  const pendingForm = useRef<FormKey | null>(null);
  useEffect(() => {
    const next = pendingForm.current;
    pendingForm.current = null;
    if (next) showForm(next);
    else resetForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Runs a save: validation errors stop it; server errors show in the form.
  async function submit(errors: FieldErrors, save: () => Promise<unknown>, after: () => void) {
    if (Object.keys(errors).length) {
      setFormErrors(errors);
      return;
    }
    setSaving(true);
    setFormErrors({});
    try {
      await save();
    } catch (err) {
      setFormErrors({ _form: apiErrorText(err) });
      setSaving(false);
      return;
    }
    resetForm();
    after();
  }

  // Select first route when routes change
  useEffect(() => {
    if (routes.length > 0 && !selectedRoute) {
      setSelectedRoute(routes[0]);
      setPath(routes[0].path);
      setMethod(routes[0].method);
    }
  }, [routes]);

  // Environments, deployments, auth policies and schemas are needed by the
  // Test panel too, so load them up front rather than only on their tabs.
  useEffect(() => {
    if (!apiId) return;
    apiKeysService
      .listEnvironments()
      .then(setEnvironments)
      .catch(() => {});
    listDeployments(apiId)
      .then(setDeployments)
      .catch(() => {});
    listAuthPolicies(apiId)
      .then(setAuthPolicies)
      .catch(() => {});
    listSchemas(apiId)
      .then(setSchemas)
      .catch(() => {});
  }, [apiId]);

  const envById = useMemo(
    () => new Map(environments.map((e) => [e.id, e])),
    [environments],
  );

  // Environments this API is actually deployed to — the only valid ?env values
  const deployedEnvs = useMemo(
    () =>
      deployments
        .filter((d) => d.status === "deployed")
        .map((d) => envById.get(d.environment_id))
        .filter((e): e is Environment => !!e),
    [deployments, envById],
  );

  // Default the test environment to the first deployed one
  useEffect(() => {
    if (!deployedEnvs.some((e) => e.slug === testEnv)) {
      setTestEnv(deployedEnvs[0]?.slug ?? "");
    }
  }, [deployedEnvs]);

  // The gateway enforces only the first auth policy and the first schema
  const keyPolicy = authPolicies[0]?.type === "apiKey" ? authPolicies[0] : null;
  const keyHeader =
    (keyPolicy?.config as any)?.header_name || "X-API-Key";
  const bodySchemaActive = schemas.length > 0;
  const testParams = pathParams(path);

  // Load sub-resource data when tab changes
  useEffect(() => {
    if (!apiId || activeTab === 0) return;
    setSubLoading(true);
    const loaders: Record<number, () => Promise<void>> = {
      1: () => listDeployments(apiId).then(setDeployments),
      2: () => listAuthPolicies(apiId).then(setAuthPolicies),
      3: () => listRateLimits(apiId).then(setRateLimits),
      4: () => listSchemas(apiId).then(setSchemas),
      5: () => listBackendPools(apiId).then(setBackendPools),
    };
    (loaders[activeTab]?.() ?? Promise.resolve())
      .catch(() => {})
      .finally(() => setSubLoading(false));
  }, [activeTab, apiId]);

  async function handleTest() {
    setTestError(null);
    const errs = validateTest({
      deployed: deployedEnvs.length > 0,
      env: testEnv,
      path,
      method,
      params: paramValues,
      apiKeyRequired: !!keyPolicy,
      apiKey: testApiKey,
      body,
      bodyRequired: bodySchemaActive,
    });
    setTestErrors(errs);
    if (Object.keys(errs).length) return;

    setResponse("");
    const start = performance.now();
    try {
      const testPath = fillPath(path, paramValues);
      const sendsBody = METHODS_WITH_BODY.includes(method);
      const requestData = sendsBody && body.trim() ? JSON.parse(body) : undefined;

      // Route through gateway instead of calling the integration URL directly
      // gatewayClient sends no dashboard token or cookies — the gateway would
      // forward them to the upstream backend.
      const gwResponse = await gatewayClient.request({
        method: method as any,
        url: `/gw/${apiId}${testPath}`,
        params: testEnv ? { env: testEnv } : undefined,
        data: requestData,
        headers: testApiKey.trim() ? { [keyHeader]: testApiKey.trim() } : {},
        validateStatus: () => true,
      });

      const end = performance.now();
      setLatency(Math.round(end - start));
      setResponse(JSON.stringify(gwResponse.data, null, 2));

      if (gwResponse.status >= 400) {
        const detail = gwResponse.data?.detail;
        setTestError(
          `HTTP ${gwResponse.status}` +
            (typeof detail === "string" ? ` — ${detail}` : ""),
        );
      }
    } catch (err: any) {
      const end = performance.now();
      setLatency(Math.round(end - start));
      setTestError(err?.message || String(err));
      setResponse(String(err));
    }
  }

  const handleRouteSelect = (route: Route) => {
    setSelectedRoute(route);
    setPath(route.path);
    setMethod(route.method);
    setParamValues({});
    setTestErrors({});
    setResponse("");
    setLatency(null);
    setTestError(null);
  };

  // ── Sub-resource action helpers ──────────────────────────────────────────

  function handleCreateDeployment() {
    if (!apiId) return;
    submit(
      validateDeployment({ envId: dEnvId, url: dUrlOverride }),
      () =>
        createDeployment(apiId, {
          environment_id: Number(dEnvId),
          target_url_override: dUrlOverride.trim(),
          notes: dNotes.trim() || undefined,
        }),
      () => {
        listDeployments(apiId).then(setDeployments);
        // First deploy promotes draft → active on the server
        refreshStatus();
      },
    );
  }

  async function handleDeleteDeployment(id: number) {
    if (!apiId) return;
    await deleteDeployment(apiId, id);
    // Undeploy is a soft delete (status → inactive); keep the row so the
    // history stays visible, and pick up a possible active → draft change.
    listDeployments(apiId).then(setDeployments);
    refreshStatus();
  }

  // Open the Deploy form from anywhere (lifecycle bar, Test panel)
  function openDeployForm() {
    if (activeTab === 1) {
      showForm("deploy");
    } else {
      pendingForm.current = "deploy";
      setActiveTab(1);
    }
  }

  function handleCreateAuthPolicy() {
    if (!apiId) return;
    const { errors, config } = validateAuthPolicy({ name: apName, type: apType, config: apConfig });
    submit(
      errors,
      () => createAuthPolicy(apiId, { name: apName.trim(), type: apType as any, config }),
      () => listAuthPolicies(apiId).then(setAuthPolicies),
    );
  }

  async function handleDeleteAuthPolicy(id: number) {
    if (!apiId) return;
    await deleteAuthPolicy(apiId, id);
    setAuthPolicies((d) => d.filter((x) => x.id !== id));
  }

  function handleCreateRateLimit() {
    if (!apiId) return;
    submit(
      validateRateLimit({ name: rlName, limit: rlLimit, window: rlWindow }),
      () =>
        createRateLimit(apiId, {
          name: rlName.trim(),
          algorithm: rlAlgo,
          limit: Number(rlLimit),
          window_seconds: Number(rlWindow),
          key_type: rlKeyType,
        }),
      () => listRateLimits(apiId).then(setRateLimits),
    );
  }

  async function handleDeleteRateLimit(id: number) {
    if (!apiId) return;
    await deleteRateLimit(apiId, id);
    setRateLimits((d) => d.filter((x) => x.id !== id));
  }

  function handleCreateSchema() {
    if (!apiId) return;
    const { errors, definition } = validateSchema({ name: scName, definition: scDef });
    submit(
      errors,
      () => createSchema(apiId, { name: scName.trim(), definition }),
      () => listSchemas(apiId).then(setSchemas),
    );
  }

  async function handleDeleteSchema(id: number) {
    if (!apiId) return;
    await deleteSchema(apiId, id);
    setSchemas((d) => d.filter((x) => x.id !== id));
  }

  function handleCreateBackendPool() {
    if (!apiId) return;
    const { errors, backends } = validateBackendPool({ name: bpName, backends: bpBackends });
    submit(
      errors,
      () => createBackendPool(apiId, { name: bpName.trim(), algorithm: bpAlgo, backends }),
      () => listBackendPools(apiId).then(setBackendPools),
    );
  }

  async function handleDeleteBackendPool(id: number) {
    if (!apiId) return;
    await deleteBackendPool(apiId, id);
    setBackendPools((d) => d.filter((x) => x.id !== id));
  }

  async function handleToggleBackendHealth(
    pool: BackendPool,
    url: string,
    healthy: boolean,
  ) {
    if (!apiId) return;
    const updated = await patchBackendHealth(apiId, pool.id, url, healthy);
    setBackendPools((d) => d.map((p) => (p.id === updated.id ? updated : p)));
  }

  if (loading) {
    return <DetailPageSkeleton />;
  }

  if (error || !apiData) {
    return (
      <Container maxWidth="lg" sx={{ py: 2 }}>
        <Alert severity="error">Error: {error || "API not found"}</Alert>
      </Container>
    );
  }

  // ── Tab panels ───────────────────────────────────────────────────────────

  const err = formErrors;
  const footer = (onCreate: () => void, createLabel = "Create") => (
    <FormFooter
      error={err._form}
      saving={saving}
      onCreate={onCreate}
      onCancel={resetForm}
      createLabel={createLabel}
    />
  );

  const deploymentsTab = (
    <SubResourcePanel loading={subLoading}>
      <PanelHeader
        title="Deployments"
        addLabel="Deploy"
        open={openForm === "deploy"}
        onToggle={() => toggleForm("deploy")}
      />
      <Collapse in={openForm === "deploy"} unmountOnExit>
        <Paper sx={{ p: 2, mb: 2, bgcolor: "background.default" }} elevation={0}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Deploying makes this API live in the gateway for one environment.
            The <b>Backend URL</b> is the real service the gateway forwards
            requests to, e.g. <code>https://jsonplaceholder.typicode.com</code>.
            A call to <code>/gw/{apiId}/users?env=&lt;env&gt;</code> is
            forwarded to <code>&lt;Backend URL&gt;/users</code>.
          </Typography>
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "flex-start" }}>
            <FormControl size="small" sx={{ minWidth: 170 }} required error={!!err.env}>
              <InputLabel>Environment</InputLabel>
              <Select
                label="Environment"
                value={dEnvId}
                onChange={(e) => {
                  setDEnvId(String(e.target.value));
                  clearErr("env");
                }}
              >
                {environments.map((env) => (
                  <MenuItem key={env.id} value={String(env.id)}>
                    {env.name}
                  </MenuItem>
                ))}
              </Select>
              {err.env && <FormHelperText>{err.env}</FormHelperText>}
            </FormControl>
            <TextField
              label="Backend URL (target)"
              required
              value={dUrlOverride}
              onChange={(e) => {
                setDUrlOverride(e.target.value);
                clearErr("url");
              }}
              error={!!err.url}
              helperText={err.url}
              size="small"
              placeholder="https://api.example.com"
              sx={{ flex: 2, minWidth: 220 }}
            />
            <TextField
              label="Notes"
              value={dNotes}
              onChange={(e) => setDNotes(e.target.value)}
              size="small"
              sx={{ flex: 1, minWidth: 160 }}
            />
          </Box>
          {footer(handleCreateDeployment, "Deploy")}
        </Paper>
      </Collapse>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>ID</TableCell>
            <TableCell>Environment</TableCell>
            <TableCell>Status</TableCell>
            <TableCell>URL Override</TableCell>
            <TableCell>Deployed At</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody>
          {deployments.length === 0 ? (
            <TableRow>
              <TableCell colSpan={6} align="center">
                <Typography color="text.secondary" variant="body2">
                  No deployments
                </Typography>
              </TableCell>
            </TableRow>
          ) : (
            deployments.map((d) => (
              <TableRow key={d.id}>
                <TableCell>{d.id}</TableCell>
                <TableCell>
                  {envById.get(d.environment_id)?.name ?? d.environment_id}
                </TableCell>
                <TableCell>
                  <Chip
                    label={d.status}
                    size="small"
                    color={d.status === "deployed" ? "success" : "default"}
                  />
                </TableCell>
                <TableCell sx={{ fontFamily: "monospace", fontSize: "0.75rem" }}>
                  {d.target_url_override || "—"}
                </TableCell>
                <TableCell>
                  {d.deployed_at ? new Date(d.deployed_at).toLocaleString() : "—"}
                </TableCell>
                <TableCell>
                  {d.status === "deployed" && (
                    <IconButton
                      size="small"
                      title="Undeploy from this environment"
                      aria-label="Undeploy"
                      onClick={() => handleDeleteDeployment(d.id)}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  )}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </SubResourcePanel>
  );

  const authPoliciesTab = (
    <SubResourcePanel loading={subLoading}>
      <PanelHeader
        title="Auth Policies"
        open={openForm === "auth"}
        onToggle={() => toggleForm("auth")}
        limitNote={authPolicies.length ? "One policy per API. Delete it to use a different one." : undefined}
      />
      {authPolicies.length > 1 && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          The gateway only enforces the first policy ({authPolicies[0].name}).
          The others are ignored.
        </Alert>
      )}
      <Collapse in={openForm === "auth"} unmountOnExit>
        <Paper sx={{ p: 2, mb: 2, bgcolor: "background.default" }} elevation={0}>
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "flex-start" }}>
            <TextField
              label="Name"
              required
              value={apName}
              onChange={(e) => {
                setApName(e.target.value);
                clearErr("name");
              }}
              error={!!err.name}
              helperText={err.name}
              size="small"
              sx={{ width: 180 }}
            />
            <FormControl size="small" sx={{ width: 150 }} required>
              <InputLabel>Type</InputLabel>
              <Select
                label="Type"
                value={apType}
                onChange={(e) => {
                  setApType(e.target.value);
                  setApConfig(AUTH_CONFIG_TEMPLATES[e.target.value] ?? "{}");
                  clearErr("config");
                }}
              >
                {AUTH_TYPES.map((t) => (
                  <MenuItem key={t} value={t}>
                    {t}
                  </MenuItem>
                ))}
              </Select>
              <FormHelperText>{AUTH_TYPE_HELP[apType]}</FormHelperText>
            </FormControl>
            <TextField
              label="Config (JSON)"
              value={apConfig}
              onChange={(e) => {
                setApConfig(e.target.value);
                clearErr("config");
              }}
              error={!!err.config}
              helperText={err.config || "Filled in for the chosen type; edit the values."}
              multiline
              minRows={3}
              size="small"
              sx={{ flex: 1, minWidth: 240 }}
              InputProps={{ sx: { fontFamily: "monospace", fontSize: "0.8rem" } }}
            />
          </Box>
          {footer(handleCreateAuthPolicy)}
        </Paper>
      </Collapse>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Name</TableCell>
            <TableCell>Type</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody>
          {authPolicies.length === 0 ? (
            <TableRow>
              <TableCell colSpan={3} align="center">
                <Typography color="text.secondary" variant="body2">
                  No auth policies: anyone can call this API
                </Typography>
              </TableCell>
            </TableRow>
          ) : (
            authPolicies.map((p, i) => (
              <TableRow key={p.id}>
                <TableCell>
                  {p.name}
                  {i === 0 && authPolicies.length > 1 && (
                    <Chip label="enforced" size="small" color="success" sx={{ ml: 1 }} />
                  )}
                </TableCell>
                <TableCell>
                  <Chip label={p.type} size="small" />
                </TableCell>
                <TableCell>
                  <IconButton size="small" aria-label="Delete policy" onClick={() => handleDeleteAuthPolicy(p.id)}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </SubResourcePanel>
  );

  const rateLimitsTab = (
    <SubResourcePanel loading={subLoading}>
      <PanelHeader
        title="Rate Limits"
        open={openForm === "rate"}
        onToggle={() => toggleForm("rate")}
      />
      {rateLimits.length > 1 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Every rule applies: a request is refused as soon as any one of them is exceeded.
        </Typography>
      )}
      <Collapse in={openForm === "rate"} unmountOnExit>
        <Paper sx={{ p: 2, mb: 2, bgcolor: "background.default" }} elevation={0}>
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "flex-start" }}>
            <TextField
              label="Name"
              required
              value={rlName}
              onChange={(e) => {
                setRlName(e.target.value);
                clearErr("name");
              }}
              error={!!err.name}
              helperText={err.name}
              placeholder="e.g. Default"
              size="small"
              sx={{ width: 160 }}
            />
            <FormControl size="small" sx={{ width: 160 }}>
              <InputLabel>Algorithm</InputLabel>
              <Select label="Algorithm" value={rlAlgo} onChange={(e) => setRlAlgo(e.target.value)}>
                {RATE_LIMIT_ALGORITHMS.map((a) => (
                  <MenuItem key={a} value={a}>
                    {a}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label="Limit"
              required
              value={rlLimit}
              onChange={(e) => {
                setRlLimit(e.target.value);
                clearErr("limit");
              }}
              error={!!err.limit}
              helperText={err.limit || "requests"}
              size="small"
              type="number"
              inputProps={{ min: 1, max: 1000000, step: 1 }}
              sx={{ width: 130 }}
            />
            <TextField
              label="Window (s)"
              required
              value={rlWindow}
              onChange={(e) => {
                setRlWindow(e.target.value);
                clearErr("window");
              }}
              error={!!err.window}
              helperText={err.window || "1 – 86,400"}
              size="small"
              type="number"
              inputProps={{ min: 1, max: 86400, step: 1 }}
              sx={{ width: 130 }}
            />
            <FormControl size="small" sx={{ width: 140 }}>
              <InputLabel>Key Type</InputLabel>
              <Select label="Key Type" value={rlKeyType} onChange={(e) => setRlKeyType(e.target.value)}>
                {RATE_LIMIT_KEY_TYPES.map((k) => (
                  <MenuItem key={k} value={k}>
                    {k}
                  </MenuItem>
                ))}
              </Select>
              <FormHelperText>
                {rlKeyType === "global"
                  ? "One counter for all callers"
                  : rlKeyType === "per-ip"
                    ? "A counter per client IP"
                    : "A counter per API key"}
              </FormHelperText>
            </FormControl>
          </Box>
          {footer(handleCreateRateLimit)}
        </Paper>
      </Collapse>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Algorithm</TableCell>
            <TableCell>Limit</TableCell>
            <TableCell>Window (s)</TableCell>
            <TableCell>Key Type</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody>
          {rateLimits.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} align="center">
                <Typography color="text.secondary" variant="body2">
                  No rate limits
                </Typography>
              </TableCell>
            </TableRow>
          ) : (
            rateLimits.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <Chip label={r.algorithm} size="small" />
                </TableCell>
                <TableCell>{r.limit}</TableCell>
                <TableCell>{r.window_seconds}</TableCell>
                <TableCell>{r.key_type}</TableCell>
                <TableCell>
                  <IconButton size="small" aria-label="Delete rate limit" onClick={() => handleDeleteRateLimit(r.id)}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </SubResourcePanel>
  );

  const schemasTab = (
    <SubResourcePanel loading={subLoading}>
      <PanelHeader
        title="Schemas"
        open={openForm === "schema"}
        onToggle={() => toggleForm("schema")}
        limitNote={schemas.length ? "One schema per API. Delete it to use a different one." : undefined}
      />
      <Collapse in={openForm === "schema"} unmountOnExit>
        <Paper sx={{ p: 2, mb: 2, bgcolor: "background.default" }} elevation={0}>
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "flex-start" }}>
            <TextField
              label="Name"
              required
              value={scName}
              onChange={(e) => {
                setScName(e.target.value);
                clearErr("name");
              }}
              error={!!err.name}
              helperText={err.name}
              size="small"
              sx={{ width: 180 }}
            />
            <TextField
              label="JSON Schema Definition"
              required
              value={scDef}
              onChange={(e) => {
                setScDef(e.target.value);
                clearErr("definition");
              }}
              error={!!err.definition}
              helperText={
                err.definition ||
                "Request bodies that don't match get a 422 from the gateway."
              }
              multiline
              minRows={5}
              size="small"
              sx={{ flex: 1, minWidth: 280 }}
              InputProps={{ sx: { fontFamily: "monospace", fontSize: "0.8rem" } }}
            />
          </Box>
          {footer(handleCreateSchema)}
        </Paper>
      </Collapse>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Name</TableCell>
            <TableCell>Definition (preview)</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody>
          {schemas.length === 0 ? (
            <TableRow>
              <TableCell colSpan={3} align="center">
                <Typography color="text.secondary" variant="body2">
                  No schemas
                </Typography>
              </TableCell>
            </TableRow>
          ) : (
            schemas.map((s) => (
              <TableRow key={s.id}>
                <TableCell>{s.name}</TableCell>
                <TableCell
                  sx={{
                    fontFamily: "monospace",
                    fontSize: "0.75rem",
                    maxWidth: 400,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {s.definition
                    ? JSON.stringify(s.definition).slice(0, 80)
                    : s.raw?.slice(0, 80) || "—"}
                </TableCell>
                <TableCell>
                  <IconButton size="small" aria-label="Delete schema" onClick={() => handleDeleteSchema(s.id)}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </SubResourcePanel>
  );

  const backendPoolsTab = (
    <SubResourcePanel loading={subLoading}>
      <PanelHeader
        title="Backend Pools"
        open={openForm === "pool"}
        onToggle={() => toggleForm("pool")}
        limitNote={backendPools.length ? "One pool per API. Delete it to use a different one." : undefined}
      />
      <Collapse in={openForm === "pool"} unmountOnExit>
        <Paper sx={{ p: 2, mb: 2, bgcolor: "background.default" }} elevation={0}>
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "flex-start" }}>
            <TextField
              label="Pool Name"
              required
              value={bpName}
              onChange={(e) => {
                setBpName(e.target.value);
                clearErr("name");
              }}
              error={!!err.name}
              helperText={err.name}
              size="small"
              sx={{ width: 180 }}
            />
            <FormControl size="small" sx={{ width: 180 }}>
              <InputLabel>Algorithm</InputLabel>
              <Select label="Algorithm" value={bpAlgo} onChange={(e) => setBpAlgo(e.target.value)}>
                {POOL_ALGORITHMS.map((a) => (
                  <MenuItem key={a} value={a}>
                    {a}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label="Backends (JSON list)"
              required
              value={bpBackends}
              onChange={(e) => {
                setBpBackends(e.target.value);
                clearErr("backends");
              }}
              error={!!err.backends}
              helperText={
                err.backends ||
                'Each: {"url": "https://…", "weight": 1, "healthy": true}'
              }
              multiline
              minRows={4}
              size="small"
              sx={{ flex: 1, minWidth: 280 }}
              InputProps={{ sx: { fontFamily: "monospace", fontSize: "0.8rem" } }}
            />
          </Box>
          {footer(handleCreateBackendPool)}
        </Paper>
      </Collapse>
      {backendPools.map((pool) => (
        <Paper key={pool.id} sx={{ mb: 2, p: 2, bgcolor: "background.default" }} elevation={0}>
          <Box sx={{ display: "flex", justifyContent: "space-between", mb: 1 }}>
            <Typography variant="subtitle1" fontWeight={600}>
              {pool.name}
              <Chip label={pool.algorithm} size="small" sx={{ ml: 1 }} />
            </Typography>
            <IconButton size="small" aria-label="Delete pool" onClick={() => handleDeleteBackendPool(pool.id)}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Box>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>URL</TableCell>
                <TableCell>Weight</TableCell>
                <TableCell>Healthy</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pool.backends.map((b) => (
                <TableRow key={b.url}>
                  <TableCell sx={{ fontFamily: "monospace", fontSize: "0.75rem" }}>
                    {b.url}
                  </TableCell>
                  <TableCell>{b.weight}</TableCell>
                  <TableCell>
                    <Switch
                      size="small"
                      checked={b.healthy}
                      onChange={(e) => handleToggleBackendHealth(pool, b.url, e.target.checked)}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      ))}
      {backendPools.length === 0 && openForm !== "pool" && (
        <Typography color="text.secondary" variant="body2" sx={{ mt: 1 }}>
          No backend pools. Click "Add" to create one.
        </Typography>
      )}
    </SubResourcePanel>
  );

  const tabPanels: Record<number, React.ReactElement> = {
    1: deploymentsTab,
    2: authPoliciesTab,
    3: rateLimitsTab,
    4: schemasTab,
    5: backendPoolsTab,
  };

  // ── Lifecycle bar ────────────────────────────────────────────────────────
  // draft → (deploy) → active → (deprecate) → deprecated
  const lifecycleSteps: { key: APIStatus; label: string }[] = [
    { key: "draft", label: "Draft" },
    { key: "active", label: "Active" },
    { key: "deprecated", label: "Deprecated" },
  ];
  const stepIndex = lifecycleSteps.findIndex((s) => s.key === apiStatus);
  const envNames = deployedEnvs.map((e) => e.name).join(", ");
  const lifecycleText: Record<APIStatus, string> = {
    draft:
      "Not live. The gateway rejects calls to this API (503) until you deploy it to an environment.",
    active: `Live in ${envNames || "no environment"}. The gateway forwards /gw/${apiId}/…?env=<environment> to that deployment's backend URL.`,
    deprecated:
      "Retired. Deployments are kept, but the gateway answers every call with 410 Gone.",
  };
  // Restoring a deprecated API puts it back to active only if a deployment
  // still exists; otherwise it goes back to draft.
  const restoreTo: APIStatus = deployedEnvs.length > 0 ? "active" : "draft";

  const lifecycleBar = (
    <Paper sx={{ p: 2, mb: 2 }} elevation={1}>
      <Box
        sx={{
          display: "flex",
          flexWrap: "wrap",
          gap: 2,
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            {apiData.name}{" "}
            <Typography component="span" color="text.secondary">
              v{apiData.version}
            </Typography>
          </Typography>
        </Box>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {apiStatus === "draft" && (
            <Button variant="contained" onClick={openDeployForm}>
              Deploy
            </Button>
          )}
          {apiStatus === "active" && (
            <Button variant="outlined" onClick={openDeployForm}>
              Deploy to another environment
            </Button>
          )}
          {apiStatus !== "deprecated" ? (
            <Button
              color="warning"
              disabled={statusBusy}
              onClick={() => {
                if (
                  window.confirm(
                    `Deprecate "${apiData.name}"? The gateway will answer every call with 410 Gone until you restore it.`,
                  )
                )
                  handleSetStatus("deprecated");
              }}
            >
              Deprecate
            </Button>
          ) : (
            <Button
              variant="contained"
              disabled={statusBusy}
              onClick={() => handleSetStatus(restoreTo)}
            >
              Restore to {restoreTo}
            </Button>
          )}
        </Box>
      </Box>

      <Stepper activeStep={stepIndex} alternativeLabel sx={{ mt: 2 }}>
        {lifecycleSteps.map((s, i) => (
          <Step key={s.key} completed={i < stepIndex}>
            <StepLabel error={s.key === "deprecated" && i === stepIndex}>
              {s.label}
            </StepLabel>
          </Step>
        ))}
      </Stepper>

      <Alert
        severity={
          apiStatus === "active"
            ? "success"
            : apiStatus === "deprecated"
              ? "error"
              : "info"
        }
        sx={{ mt: 2 }}
      >
        {lifecycleText[apiStatus]}
      </Alert>
      <Notice show={statusError} severity="error" sx={{ mt: 1 }}>
          {statusError}
        </Notice>
    </Paper>
  );

  return (
    <Container maxWidth="xl" sx={{ py: 2 }}>
      {lifecycleBar}

      {/* Tab navigation */}
      <Paper sx={{ mb: 2 }} elevation={1}>
        <Tabs
          value={activeTab}
          onChange={(_, v) => setActiveTab(v)}
          variant="scrollable"
          scrollButtons="auto"
        >
          {API_DETAIL_TABS.map((label) => (
            <Tab key={label} label={label} />
          ))}
        </Tabs>
      </Paper>

      {/* Sub-resource tabs (1-5) */}
      {activeTab !== 0 && tabPanels[activeTab]}

      {/* Overview tab (0) */}
      {activeTab === 0 && (
        <Grid container spacing={2}>
          {/* Left Sidebar - Routes List */}
          <Grid item xs={12} md={3}>
            <Paper
              sx={{ p: 2, bgcolor: "background.paper", color: "text.primary" }}
              elevation={1}
            >
              <Box
                sx={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  mb: 1,
                }}
              >
                <Typography variant="h6" gutterBottom>
                  {apiData.name}
                </Typography>
                <Chip
                  label={apiType === "rest" ? "REST" : "GraphQL"}
                  size="small"
                  color={apiType === "rest" ? "primary" : "secondary"}
                />
              </Box>
              <Typography
                variant="caption"
                color="text.secondary"
                display="block"
                gutterBottom
              >
                v{apiData.version}
              </Typography>
              {routes.length === 0 && (
                <Alert severity="info" sx={{ mt: 2, fontSize: "0.8rem" }}>
                  No methods defined yet. Use <b>Edit</b> on the APIs list to
                  add methods to a resource. The gateway still forwards any
                  path once the API is deployed.
                </Alert>
              )}
              <List component="nav" sx={{ mt: 2 }}>
                {routes.map((route, index) => (
                  <ListItem key={index} disablePadding>
                    <ListItemButton
                      selected={
                        selectedRoute?.path === route.path &&
                        selectedRoute?.method === route.method
                      }
                      onClick={() => handleRouteSelect(route)}
                    >
                      <ListItemText
                        primary={
                          <Box>
                            <Chip
                              label={route.method}
                              size="small"
                              color={
                                apiType === "rest" ? "primary" : "secondary"
                              }
                              sx={{ mr: 1, minWidth: 60 }}
                            />
                            {route.path}
                          </Box>
                        }
                      />
                    </ListItemButton>
                  </ListItem>
                ))}
              </List>
            </Paper>
          </Grid>

          {/* Middle - Route Details */}
          <Grid item xs={12} md={6}>
            <Paper
              sx={{ p: 2, bgcolor: "background.paper", color: "text.primary" }}
              elevation={1}
            >
              <Box
                sx={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  mb: 2,
                }}
              >
                <Typography variant="h6">
                  <Chip
                    label={selectedRoute?.method || "GET"}
                    size="small"
                    color={apiType === "rest" ? "primary" : "secondary"}
                    sx={{ mr: 1 }}
                  />
                  {selectedRoute?.path || "/"}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {apiData.name} / {apiId}
                </Typography>
              </Box>

              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: "1fr",
                  gap: 2,
                  mt: 2,
                }}
              >
                {/* Method Request */}
                <Paper
                  sx={{ p: 2, bgcolor: "background.default" }}
                  elevation={0}
                >
                  <Typography variant="subtitle1" gutterBottom>
                    {apiType === "rest"
                      ? "Method Request"
                      : "Operation Details"}
                  </Typography>
                  <Box sx={{ mt: 1 }}>
                    {apiType === "rest" ? (
                      <>
                        <Box
                          sx={{
                            display: "flex",
                            justifyContent: "space-between",
                            mb: 1,
                          }}
                        >
                          <Typography>Authorization</Typography>
                          <Typography color="text.secondary">
                            {selectedRoute?.auth || "NONE"}
                          </Typography>
                        </Box>
                        {selectedRoute?.requestBodyModel && (
                          <Box
                            sx={{
                              display: "flex",
                              justifyContent: "space-between",
                              mt: 1,
                            }}
                          >
                            <Typography>Request Body Model</Typography>
                            <Typography color="text.secondary">
                              {selectedRoute.requestBodyModel}
                            </Typography>
                          </Box>
                        )}
                      </>
                    ) : (
                      <>
                        <Box
                          sx={{
                            display: "flex",
                            justifyContent: "space-between",
                            mb: 1,
                          }}
                        >
                          <Typography>Operation Type</Typography>
                          <Typography color="text.secondary">
                            {selectedRoute?.method || "QUERY"}
                          </Typography>
                        </Box>
                        <Box
                          sx={{
                            display: "flex",
                            justifyContent: "space-between",
                            mt: 1,
                          }}
                        >
                          <Typography>Resolver</Typography>
                          <Typography
                            color="text.secondary"
                            sx={{
                              maxWidth: 300,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {selectedRoute?.integration?.url || "—"}
                          </Typography>
                        </Box>
                      </>
                    )}
                  </Box>
                </Paper>

                {/* Request Validation */}
                <Paper
                  sx={{ p: 2, bgcolor: "background.default" }}
                  elevation={0}
                >
                  <Typography variant="subtitle1" gutterBottom>
                    {apiType === "rest"
                      ? "Request Validation"
                      : "Schema Validation"}
                  </Typography>
                  <Typography color="text.secondary">
                    {selectedRoute?.validation ||
                      (apiType === "rest"
                        ? "Params Body: None"
                        : "Schema: None")}
                  </Typography>
                </Paper>

                {/* Logs */}
                <Paper
                  sx={{ p: 2, bgcolor: "background.default" }}
                  elevation={0}
                >
                  <Typography variant="subtitle1" gutterBottom>
                    Logs
                  </Typography>
                  <Box
                    component="pre"
                    sx={{
                      whiteSpace: "pre-wrap",
                      fontFamily: "monospace",
                      fontSize: "0.875rem",
                      m: 0,
                      p: 1,
                      bgcolor: "background.paper",
                      borderRadius: 1,
                    }}
                  >
                    {apiType === "rest"
                      ? `START Request
Received request: ${selectedRoute?.path || "/"}
Authorization: ${selectedRoute?.auth || "NONE"}
END Request`
                      : `START ${selectedRoute?.method || "QUERY"}
Operation: ${selectedRoute?.path || "/"}
Resolver: ${selectedRoute?.integration?.url || "Not configured"}
END ${selectedRoute?.method || "QUERY"}`}
                  </Box>
                </Paper>
              </Box>
            </Paper>
          </Grid>

          {/* Right Sidebar - Testing */}
          <Grid item xs={12} md={3}>
            <Paper
              sx={{
                p: 2,
                bgcolor: "background.paper",
                color: "text.primary",
                position: "sticky",
                top: 16,
              }}
              elevation={1}
            >
              <Typography variant="h6" gutterBottom>
                Test via Gateway
              </Typography>

              <Alert severity="info" sx={{ mb: 1, fontSize: "0.75rem" }}>
                <Typography variant="caption" display="block">
                  Requests go to <code>/gw/{apiId}{"<path>"}</code>
                  {testEnv ? (
                    <>
                      {" "}
                      <code>?env={testEnv}</code>
                    </>
                  ) : null}
                  , and the gateway forwards them to the backend URL of that
                  deployment.
                </Typography>
              </Alert>

              <Box
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 1.5,
                  mt: 2,
                }}
              >
                {apiStatus === "deprecated" && (
                  <Alert severity="error" sx={{ fontSize: "0.75rem" }}>
                    This API is deprecated, so the gateway answers 410 Gone.
                    Restore it from the bar at the top to test again.
                  </Alert>
                )}
                {deployedEnvs.length === 0 ? (
                  <Alert severity="warning" sx={{ fontSize: "0.75rem" }}>
                    This API isn't deployed yet, so the gateway will reject
                    test calls.{" "}
                    <Button
                      size="small"
                      onClick={openDeployForm}
                      sx={{ p: 0, minWidth: 0, verticalAlign: "baseline" }}
                    >
                      Deploy it
                    </Button>{" "}
                    to an environment with the backend URL to forward to.
                  </Alert>
                ) : (
                  <FormControl size="small" fullWidth required error={!!testErrors.env}>
                    <InputLabel id="test-env-label">Environment</InputLabel>
                    <Select
                      labelId="test-env-label"
                      label="Environment"
                      value={testEnv}
                      onChange={(e) => setTestEnv(String(e.target.value))}
                    >
                      {deployedEnvs.map((env) => (
                        <MenuItem key={env.slug} value={env.slug}>
                          {env.name}
                        </MenuItem>
                      ))}
                    </Select>
                    {testErrors.env && <FormHelperText>{testErrors.env}</FormHelperText>}
                  </FormControl>
                )}

                {routes.length > 0 ? (
                  // The method comes from the endpoint defined in the
                  // designer, so it isn't editable here.
                  <FormControl size="small" fullWidth required>
                    <InputLabel id="test-endpoint-label">Endpoint</InputLabel>
                    <Select
                      labelId="test-endpoint-label"
                      label="Endpoint"
                      value={Math.max(
                        0,
                        routes.findIndex(
                          (r) => r.path === selectedRoute?.path && r.method === selectedRoute?.method,
                        ),
                      )}
                      onChange={(e) => handleRouteSelect(routes[Number(e.target.value)])}
                      renderValue={(i) => (
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
                          <Chip label={routes[Number(i)]?.method} size="small" color="primary" />
                          <Typography noWrap fontFamily="monospace" fontSize="0.85rem">
                            {routes[Number(i)]?.path}
                          </Typography>
                        </Box>
                      )}
                    >
                      {routes.map((r, i) => (
                        <MenuItem key={`${r.method} ${r.path}`} value={i}>
                          <Chip label={r.method} size="small" sx={{ mr: 1, minWidth: 64 }} />
                          <Typography fontFamily="monospace" fontSize="0.85rem">
                            {r.path}
                          </Typography>
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                ) : (
                  // No endpoints designed yet: free-form method and path
                  <Box sx={{ display: "flex", gap: 1 }}>
                    <FormControl size="small" sx={{ width: 110, flexShrink: 0 }}>
                      <InputLabel>Method</InputLabel>
                      <Select
                        label="Method"
                        value={method}
                        onChange={(e) => setMethod(e.target.value as string)}
                      >
                        {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
                          <MenuItem key={m} value={m}>
                            {m}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <TextField
                      label="Path"
                      required
                      value={path}
                      onChange={(e) => {
                        setPath(e.target.value);
                        setTestErrors({});
                      }}
                      error={!!testErrors.path}
                      helperText={testErrors.path}
                      size="small"
                      fullWidth
                    />
                  </Box>
                )}

                {/* One required field per {placeholder} in the path */}
                {testParams.map((p) => (
                  <TextField
                    key={p}
                    label={p}
                    required
                    value={paramValues[p] ?? ""}
                    onChange={(e) => {
                      setParamValues((v) => ({ ...v, [p]: e.target.value }));
                      setTestErrors(({ [`param:${p}`]: _x, ...rest }) => rest);
                    }}
                    error={!!testErrors[`param:${p}`]}
                    helperText={testErrors[`param:${p}`] || `Replaces {${p}} in the path`}
                    size="small"
                    fullWidth
                  />
                ))}

                {testParams.length > 0 && (
                  <Typography variant="caption" color="text.secondary" sx={{ mt: -0.5 }}>
                    Calls{" "}
                    <code>
                      /gw/{apiId}
                      {fillPath(path, Object.fromEntries(testParams.map((p) => [p, paramValues[p] || `{${p}}`])))}
                    </code>
                  </Typography>
                )}

                <TextField
                  label={keyPolicy ? `API Key (${keyHeader})` : "API Key (optional)"}
                  required={!!keyPolicy}
                  value={testApiKey}
                  onChange={(e) => {
                    setTestApiKey(e.target.value);
                    setTestErrors(({ apiKey: _x, ...rest }) => rest);
                  }}
                  error={!!testErrors.apiKey}
                  helperText={
                    testErrors.apiKey ||
                    (keyPolicy
                      ? "Required: this API's auth policy checks API keys"
                      : "Not checked: this API has no API-key policy")
                  }
                  size="small"
                  fullWidth
                />

                {METHODS_WITH_BODY.includes(method) && (
                  <TextField
                    label="Request Body (JSON)"
                    required={bodySchemaActive}
                    multiline
                    minRows={5}
                    maxRows={8}
                    value={body}
                    onChange={(e) => {
                      setBody(e.target.value);
                      setTestErrors(({ body: _x, ...rest }) => rest);
                    }}
                    error={!!testErrors.body}
                    helperText={
                      testErrors.body ||
                      (bodySchemaActive
                        ? `Checked against the "${schemas[0].name}" schema`
                        : undefined)
                    }
                    size="small"
                    fullWidth
                    placeholder={'{\n  "title": "hello"\n}'}
                    InputProps={{ sx: { fontFamily: "monospace", fontSize: "0.85rem" } }}
                  />
                )}

                {testErrors._form && (
                  <Alert severity="warning" sx={{ fontSize: "0.75rem" }}>
                    {testErrors._form}
                  </Alert>
                )}

                <Button variant="contained" onClick={handleTest} fullWidth>
                  Test
                </Button>

                <Box>
                  <Typography variant="body2" color="text.secondary">
                    Latency: {latency !== null ? `${latency} ms` : "—"}
                  </Typography>
                </Box>

                {testError && (
                  <Alert severity="error" sx={{ fontSize: "0.75rem" }}>
                    {testError}
                  </Alert>
                )}

                <Box>
                  <Typography variant="subtitle2" gutterBottom>
                    Response
                  </Typography>
                  <Box
                    component="pre"
                    sx={{
                      whiteSpace: "pre-wrap",
                      fontFamily: "monospace",
                      fontSize: "0.75rem",
                      maxHeight: 300,
                      overflow: "auto",
                      m: 0,
                      p: 1,
                      bgcolor: "background.default",
                      borderRadius: 1,
                      border: "1px solid",
                      borderColor: "divider",
                    }}
                  >
                    {response || "// Response will appear here"}
                  </Box>
                </Box>
              </Box>
            </Paper>
          </Grid>
        </Grid>
      )}
    </Container>
  );
}
