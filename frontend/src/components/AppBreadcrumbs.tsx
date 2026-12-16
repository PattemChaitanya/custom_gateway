import { Link as RouterLink, useLocation } from "react-router-dom";
import { Box, Breadcrumbs, Link, Typography, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import { useQueryCache } from "../hooks/useQueryCache";
import { getAPI, type APIItem } from "../services/apis";

/** Names for URL segments that aren't just the capitalised segment. */
const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  apis: "APIs",
  create: "Create API",
  edit: "Edit",
  "api-keys": "API Keys",
  secrets: "Secrets",
  "audit-logs": "Audit Logs",
  connectors: "Connectors",
  authorizers: "Authorizers",
  environments: "Environments",
  "mini-cloud": "Mini-Cloud",
  users: "Users",
  account: "Account settings",
  accounts: "Accounts",
  metrics: "Metrics",
};

/** "auth-policies" -> "Auth Policies" */
const titleCase = (slug: string) =>
  decodeURIComponent(slug)
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

interface Crumb {
  label: React.ReactNode;
  to?: string; // absent = current page
}

/**
 * Trail of where you are, built from the URL, e.g.
 *   Home / APIs / Pattem / Deployments
 * Every crumb except the last is a link. Long trails collapse the middle
 * into a "…" button that expands on click.
 */
export default function AppBreadcrumbs() {
  const { pathname, search } = useLocation();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const isTablet = useMediaQuery(theme.breakpoints.down("md"));

  const segments = pathname.split("/").filter(Boolean);

  // /apis/:id[...] shows the API's name instead of its number. Shares the
  // cache entry the API detail page uses, so it costs no extra request there.
  const apiId =
    segments[0] === "apis" && /^\d+$/.test(segments[1] ?? "")
      ? Number(segments[1])
      : null;
  const { data: api } = useQueryCache<APIItem>(
    `api-${apiId ?? "none"}`,
    () => getAPI(apiId!),
    { enabled: apiId !== null },
  );

  const crumbs: Crumb[] = [
    {
      label: (
        <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
          <HomeOutlinedIcon sx={{ fontSize: 18 }} />
          Home
        </Box>
      ),
      to: "/dashboard",
    },
  ];

  let href = "";
  segments.forEach((seg, i) => {
    href += `/${seg}`;
    let label: string;
    if (i === 1 && apiId !== null) label = api?.name ?? `API ${apiId}`;
    else if (seg === "dashboard" && i === 0) return; // "Home" already is the dashboard
    else label = SEGMENT_LABELS[seg] ?? titleCase(seg);
    crumbs.push({ label, to: href });
  });

  // A page's selected tab (?tab=…) is the deepest level.
  const tab = new URLSearchParams(search).get("tab");
  if (tab) crumbs.push({ label: titleCase(tab) });

  // The last crumb is where you are: not a link.
  delete crumbs[crumbs.length - 1].to;

  const maxItems = isPhone ? 2 : isTablet ? 3 : 4;

  return (
    <Box
      component="nav"
      aria-label="Breadcrumb"
      sx={{
        px: { xs: 2, sm: 3 },
        py: 1.25,
        borderBottom: 1,
        borderColor: "divider",
        bgcolor: "background.paper",
      }}
    >
      <Breadcrumbs
        maxItems={maxItems}
        itemsBeforeCollapse={1}
        itemsAfterCollapse={isPhone ? 1 : 2}
        separator={<NavigateNextIcon sx={{ fontSize: 18 }} />}
        sx={{ fontSize: 14, "& .MuiBreadcrumbs-ol": { flexWrap: "nowrap" }, "& .MuiBreadcrumbs-li": { minWidth: 0 } }}
      >
        {crumbs.map((c, i) =>
          c.to ? (
            <Link
              key={i}
              component={RouterLink}
              to={c.to}
              underline="hover"
              color="text.secondary"
              sx={{ display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" }}
            >
              {c.label}
            </Link>
          ) : (
            <Typography
              key={i}
              aria-current="page"
              color="text.primary"
              fontWeight={600}
              fontSize="inherit"
              noWrap
              sx={{ display: "inline-flex", alignItems: "center" }}
            >
              {c.label}
            </Typography>
          ),
        )}
      </Breadcrumbs>
    </Box>
  );
}
