import { Link, useLocation } from "react-router-dom";
import useAuthStore from "../hooks/useAuth";
import { logout } from "../services/auth";
import { useEffect, useState } from "react";
import AppBar from "@mui/material/AppBar";
import Toolbar from "@mui/material/Toolbar";
import Typography from "@mui/material/Typography";
import IconButton from "@mui/material/IconButton";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Drawer from "@mui/material/Drawer";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Divider from "@mui/material/Divider";
import NotificationsIcon from "@mui/icons-material/Notifications";
import MenuIcon from "@mui/icons-material/Menu";
import { ThemeToggle } from "./ThemeToggle";
import usePermissions from "../hooks/usePermissions";
import Chip from "@mui/material/Chip";

const NAV_LINKS = [
  { label: "Dashboard", to: "/dashboard" },
  { label: "APIs", to: "/apis" },
  { label: "API Keys", to: "/api-keys" },
  { label: "Secrets", to: "/secrets" },
  { label: "Environments", to: "/environments" },
  { label: "Connectors", to: "/connectors" },
  { label: "Authorizers", to: "/authorizers" },
  { label: "Audit Logs", to: "/audit-logs" },
  { label: "Mini-Cloud", to: "/mini-cloud" },
] as const;

export default function Header() {
  const profile = useAuthStore((s) => s.profile);
  const { isSuperuser } = usePermissions();
  const accountId = profile?.account_id;
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Clicking the avatar while the menu is open closes it
  const handleOpen = (e: React.MouseEvent<HTMLElement>) =>
    setAnchorEl((cur) => (cur ? null : e.currentTarget));
  const handleClose = () => setAnchorEl(null);

  // Never leave the menu or drawer open across a page change
  const { pathname } = useLocation();
  useEffect(() => {
    setAnchorEl(null);
    setDrawerOpen(false);
  }, [pathname]);

  const apiUrl = (() => {
    try {
      if (typeof process !== "undefined" && (process as any).env?.VITE_API_URL)
        return (process as any).env.VITE_API_URL as string;
    } catch (_) {}
    try {
      const g = globalThis as any;
      if (g?.__VITE_API_URL) return g.__VITE_API_URL as string;
    } catch (_) {}
    return "http://localhost:8000";
  })();

  return (
    <>
      <AppBar
        position="fixed"
        color="primary"
        elevation={1}
        sx={{
          // left: { md: `${SIDEBAR_WIDTH}px` },
          // width: { md: `calc(100% - ${SIDEBAR_WIDTH}px)` },
          zIndex: 1000,
        }}
      >
        <Toolbar
          sx={{
            maxWidth: { xs: "100%", xl: 1400 },
            margin: "0 auto",
            width: "100%",
            px: { xs: 1, sm: 2 },
          }}
        >
          <Box
            sx={{ display: "flex", alignItems: "center", gap: 2, flexGrow: 1 }}
          >
            {/* Hamburger — visible on xs/sm (sidebar covers md+) */}
            <IconButton
              color="inherit"
              aria-label="open navigation menu"
              edge="start"
              onClick={() => setDrawerOpen(true)}
              sx={{ display: { xs: "inline-flex", md: "none" } }}
            >
              <MenuIcon />
            </IconButton>

            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Box
                sx={{
                  width: 36,
                  height: 36,
                  bgcolor: "secondary.main",
                  borderRadius: 1,
                  display: { xs: "flex", md: "none" },
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 700,
                }}
              >
                ▢▤
              </Box>
              <Typography
                variant="h6"
                component="div"
                noWrap
                sx={{ display: { xs: "block", md: "none" } }}
              >
                API Gateway
              </Typography>
            </Box>

            {/* Sidebar handles desktop navigation (md+) */}
          </Box>

          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Typography
              variant="body2"
              sx={{ opacity: 0.85, display: { xs: "none", md: "block" } }}
            >
              {apiUrl}
            </Typography>
            <ThemeToggle />
            <IconButton color="inherit" aria-label="notifications">
              <NotificationsIcon />
            </IconButton>

            <IconButton
              color="inherit"
              onClick={handleOpen}
              size="small"
              aria-label="user menu"
              aria-haspopup="menu"
              aria-expanded={Boolean(anchorEl)}
              aria-controls={anchorEl ? "user-menu" : undefined}
              sx={{ ml: 1 }}
            >
              <Avatar sx={{ width: 32, height: 32 }}>
                {profile && (profile.email ?? "")
                  ? (profile.email as string)[0].toUpperCase()
                  : "U"}
              </Avatar>
            </IconButton>

            <Menu
              id="user-menu"
              anchorEl={anchorEl}
              open={Boolean(anchorEl)}
              onClose={handleClose}
              // The default scroll lock hides the page scrollbar, which makes
              // the fixed top bar (and this avatar) jump sideways by its width
              // on every open/close. Keep the page as it is instead.
              disableScrollLock
              disableRestoreFocus
              anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
              transformOrigin={{ vertical: "top", horizontal: "right" }}
            >
              <Box
                component="li"
                role="none"
                sx={{ px: 2, py: 1, borderBottom: 1, borderColor: "divider", listStyle: "none" }}
              >
                <Typography variant="body2" fontWeight="bold">
                  {profile?.email}
                </Typography>
                {isSuperuser && (
                  <Chip
                    label="Superuser"
                    size="small"
                    color="error"
                    sx={{ mt: 0.5 }}
                  />
                )}
                {profile?.roles && profile.roles.length > 0 && (
                  <Box
                    sx={{
                      mt: 1,
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 0.5,
                    }}
                  >
                    {profile.roles.map((role, idx) => (
                      <Chip
                        key={idx}
                        label={role}
                        size="small"
                        variant="outlined"
                      />
                    ))}
                  </Box>
                )}
              </Box>
              <MenuItem onClick={handleClose} component={Link} to="/dashboard">
                Dashboard
              </MenuItem>
              <MenuItem
                onClick={handleClose}
                component={Link}
                to="/environments"
              >
                Environments
              </MenuItem>
              <MenuItem onClick={handleClose} component={Link} to="/account">
                My account
              </MenuItem>
              <MenuItem
                onClick={async () => {
                  try {
                    await logout();
                    window.location.href = "/";
                  } catch (_) {}
                }}
              >
                Logout
              </MenuItem>
            </Menu>
          </Box>
        </Toolbar>
      </AppBar>

      {/* Mobile navigation drawer — shown on xs/sm (sidebar handles md+) */}
      <Drawer
        anchor="left"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        sx={{
          display: { xs: "block", md: "none" },
          "& .MuiDrawer-paper": { width: 260 },
        }}
      >
        <Box sx={{ p: 2 }}>
          <Typography variant="h6" fontWeight={700}>
            API Gateway
          </Typography>
        </Box>
        <Divider />
        <List>
          {NAV_LINKS.map((link) => (
            <ListItem key={link.to} disablePadding>
              <ListItemButton
                component={Link}
                to={link.to}
                onClick={() => setDrawerOpen(false)}
              >
                <ListItemText primary={link.label} />
              </ListItemButton>
            </ListItem>
          ))}
          {accountId && (
            <ListItem disablePadding>
              <ListItemButton
                component={Link}
                to="/account"
                onClick={() => setDrawerOpen(false)}
              >
                <ListItemText primary="Account" />
              </ListItemButton>
            </ListItem>
          )}
          {isSuperuser && (
            <>
              <ListItem disablePadding>
                <ListItemButton
                  component={Link}
                  to="/users"
                  onClick={() => setDrawerOpen(false)}
                >
                  <ListItemText primary="Users" />
                </ListItemButton>
              </ListItem>
              <ListItem disablePadding>
                <ListItemButton
                  component={Link}
                  to="/accounts"
                  onClick={() => setDrawerOpen(false)}
                >
                  <ListItemText primary="Accounts" />
                </ListItemButton>
              </ListItem>
            </>
          )}
        </List>
      </Drawer>
    </>
  );
}
