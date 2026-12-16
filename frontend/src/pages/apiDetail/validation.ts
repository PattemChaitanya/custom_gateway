/**
 * Client-side checks for the API detail forms and the "Test via Gateway"
 * panel. They mirror what the backend enforces (see backend/app/api/apis/*
 * routers) so mistakes show next to the field instead of as a silent 422.
 * Each validator returns field -> message; an empty object means valid.
 * The "_form" key holds a message that isn't about one field.
 */

export type FieldErrors = Record<string, string>;

const isHttpUrl = (s: string) => /^https?:\/\/[^/\s]+/i.test(s.trim());

function parseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e: any) {
    return { ok: false, error: `Not valid JSON: ${e?.message ?? "parse error"}` };
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function intInRange(raw: string, min: number, max: number, label: string): string | null {
  if (raw.trim() === "") return `${label} is required`;
  const n = Number(raw);
  if (!Number.isInteger(n)) return `${label} must be a whole number`;
  if (n < min || n > max) return `${label} must be between ${min} and ${max.toLocaleString()}`;
  return null;
}

// ── Deployments ────────────────────────────────────────────────────────────

export function validateDeployment(f: { envId: string; url: string }): FieldErrors {
  const e: FieldErrors = {};
  if (!f.envId) e.env = "Pick an environment";
  if (!f.url.trim()) e.url = "Backend URL is required";
  else if (!isHttpUrl(f.url))
    e.url = "Must start with http:// or https://, e.g. https://jsonplaceholder.typicode.com";
  return e;
}

// ── Auth policies ──────────────────────────────────────────────────────────

export const AUTH_TYPES = ["none", "open", "apiKey", "jwt", "bearer", "oauth2"] as const;

/** Starting config shown when a type is picked. */
export const AUTH_CONFIG_TEMPLATES: Record<string, string> = {
  none: "{}",
  open: "{}",
  apiKey: '{\n  "header_name": "X-API-Key",\n  "scope_to_environment": false\n}',
  jwt: '{\n  "issuer": "",\n  "audience": "",\n  "secret": "${secret:jwt_signing_secret}"\n}',
  bearer: '{\n  "issuer": "",\n  "audience": ""\n}',
  oauth2:
    '{\n  "token_introspection_url": "https://auth.example.com/introspect",\n  "client_id": "${secret:oauth_client_id}",\n  "client_secret": "${secret:oauth_client_secret}"\n}',
};

export const AUTH_TYPE_HELP: Record<string, string> = {
  none: "No check: every request passes.",
  open: "No check: every request passes.",
  apiKey: "Callers must send a valid API key of this account in the header (default X-API-Key).",
  jwt: "Callers send Authorization: Bearer <JWT>; issuer/audience are checked if set.",
  bearer: "Callers send Authorization: Bearer <token>.",
  oauth2: "The token is checked against your token_introspection_url (required).",
};

export function validateAuthPolicy(f: { name: string; type: string; config: string }) {
  const e: FieldErrors = {};
  let config: Record<string, unknown> = {};
  if (!f.name.trim()) e.name = "Name is required";
  else if (f.name.trim().length > 100) e.name = "100 characters at most";
  if (!(AUTH_TYPES as readonly string[]).includes(f.type)) e.type = "Pick a type";

  const parsed = parseJson(f.config.trim() || "{}");
  if (!parsed.ok) e.config = parsed.error;
  else if (!isPlainObject(parsed.value)) e.config = "Config must be a JSON object { … }";
  else {
    config = parsed.value;
    if (f.type === "oauth2") {
      const url = config.token_introspection_url;
      if (typeof url !== "string" || !isHttpUrl(url))
        e.config = "oauth2 needs token_introspection_url with a full http(s) URL";
    }
    if (f.type === "apiKey" && "header_name" in config) {
      const h = config.header_name;
      if (typeof h !== "string" || !/^[A-Za-z0-9-]+$/.test(h))
        e.config = "header_name must be a header name like X-API-Key";
    }
    for (const k of ["issuer", "audience"]) {
      if (k in config && typeof config[k] !== "string") e.config = `${k} must be text`;
    }
  }
  return { errors: e, config };
}

// ── Rate limits ────────────────────────────────────────────────────────────

export const RATE_LIMIT_ALGORITHMS = ["fixed_window", "sliding_window", "token_bucket"] as const;
export const RATE_LIMIT_KEY_TYPES = ["global", "per-ip", "per-key"] as const;

export function validateRateLimit(f: { name: string; limit: string; window: string }): FieldErrors {
  const e: FieldErrors = {};
  if (!f.name.trim()) e.name = "Name is required";
  const l = intInRange(f.limit, 1, 1_000_000, "Limit");
  if (l) e.limit = l;
  const w = intInRange(f.window, 1, 86_400, "Window");
  if (w) e.window = w;
  return e;
}

// ── Schemas ────────────────────────────────────────────────────────────────

const JSON_SCHEMA_TYPES = ["object", "array", "string", "number", "integer", "boolean", "null"];

export function validateSchema(f: { name: string; definition: string }) {
  const e: FieldErrors = {};
  let definition: Record<string, unknown> = {};
  if (!f.name.trim()) e.name = "Name is required";
  const parsed = parseJson(f.definition.trim() || "{}");
  if (!parsed.ok) e.definition = parsed.error;
  else if (!isPlainObject(parsed.value)) e.definition = "A JSON Schema must be an object { … }";
  else {
    definition = parsed.value;
    const t = definition.type;
    if (t !== undefined && !(typeof t === "string" && JSON_SCHEMA_TYPES.includes(t)))
      e.definition = `"type" must be one of ${JSON_SCHEMA_TYPES.join(", ")}`;
    else if ("properties" in definition && !isPlainObject(definition.properties))
      e.definition = '"properties" must be an object';
    else if ("required" in definition && !Array.isArray(definition.required))
      e.definition = '"required" must be a list of field names';
    else if (Object.keys(definition).length === 0)
      e.definition = 'Empty schema: describe the body, e.g. {"type":"object","required":["name"]}';
  }
  return { errors: e, definition };
}

// ── Backend pools ──────────────────────────────────────────────────────────

export const POOL_ALGORITHMS = ["round_robin", "weighted", "least_connections"] as const;

export interface PoolBackend {
  url: string;
  weight: number;
  healthy: boolean;
}

export function validateBackendPool(f: { name: string; backends: string }) {
  const e: FieldErrors = {};
  let backends: PoolBackend[] = [];
  if (!f.name.trim()) e.name = "Pool name is required";
  const parsed = parseJson(f.backends.trim() || "[]");
  if (!parsed.ok) e.backends = parsed.error;
  else if (!Array.isArray(parsed.value)) e.backends = "Backends must be a JSON list [ … ]";
  else if (parsed.value.length === 0) e.backends = "Add at least one backend";
  else {
    const seen = new Set<string>();
    parsed.value.forEach((b: any, i: number) => {
      if (e.backends) return;
      const n = i + 1;
      if (!isPlainObject(b)) e.backends = `Backend ${n} must be an object`;
      else if (typeof b.url !== "string" || !isHttpUrl(b.url))
        e.backends = `Backend ${n}: url must be a full http(s) address`;
      else if (seen.has(b.url)) e.backends = `Backend ${n}: duplicate url`;
      else if (b.weight !== undefined && !(Number.isInteger(b.weight) && (b.weight as number) >= 1))
        e.backends = `Backend ${n}: weight must be a whole number of 1 or more`;
      else if (b.healthy !== undefined && typeof b.healthy !== "boolean")
        e.backends = `Backend ${n}: healthy must be true or false`;
      else seen.add(b.url);
    });
    if (!e.backends)
      backends = (parsed.value as any[]).map((b) => ({
        url: b.url.trim(),
        weight: b.weight ?? 1,
        healthy: b.healthy ?? true,
      }));
  }
  return { errors: e, backends };
}

// ── Test via Gateway ───────────────────────────────────────────────────────

/** "/users/{id}/posts/{postId}" -> ["id", "postId"] */
export function pathParams(path: string): string[] {
  return Array.from(path.matchAll(/\{([^}/]+)\}/g), (m) => m[1]);
}

/** Replaces {name} placeholders with URL-encoded values. */
export function fillPath(path: string, values: Record<string, string>): string {
  const p = path.replace(/\{([^}/]+)\}/g, (_, k) => encodeURIComponent((values[k] ?? "").trim()));
  return p.startsWith("/") ? p : `/${p}`;
}

export const METHODS_WITH_BODY = ["POST", "PUT", "PATCH"];

export function validateTest(f: {
  deployed: boolean;
  env: string;
  path: string;
  method: string;
  params: Record<string, string>;
  apiKeyRequired: boolean;
  apiKey: string;
  body: string;
  bodyRequired: boolean;
}): FieldErrors {
  const e: FieldErrors = {};
  if (!f.deployed) e._form = "Deploy this API to an environment first";
  else if (!f.env) e.env = "Pick an environment";
  if (!f.path.trim()) e.path = "Path is required";
  for (const p of pathParams(f.path)) {
    if (!(f.params[p] ?? "").trim()) e[`param:${p}`] = `${p} is required`;
  }
  if (f.apiKeyRequired && !f.apiKey.trim())
    e.apiKey = "This API has an API-key auth policy: paste a key from API Keys";
  if (METHODS_WITH_BODY.includes(f.method)) {
    if (f.body.trim()) {
      const parsed = parseJson(f.body);
      if (!parsed.ok) e.body = parsed.error;
    } else if (f.bodyRequired) {
      e.body = "This API validates request bodies against a schema: a JSON body is required";
    }
  }
  return e;
}

// ── Server errors ──────────────────────────────────────────────────────────

/** Turns an axios error (incl. FastAPI 422 lists) into one readable line. */
export function apiErrorText(err: any): string {
  const detail = err?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail))
    return detail
      .map((d) => {
        const where = Array.isArray(d?.loc) ? d.loc.filter((x: any) => x !== "body").join(".") : "";
        return where ? `${where}: ${d?.msg}` : d?.msg;
      })
      .join("; ");
  return err?.message || String(err);
}
