import { Suspense, useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuthStore } from "../hooks/useAuth";
import { getCurrentUserInfo } from "../services/auth";
import Header from "./Header";
import Sidebar from "./Sidebar";
import AppBreadcrumbs from "./AppBreadcrumbs";
import { CircularProgress, Box, Alert, AlertTitle, Button, LinearProgress } from "@mui/material";
import { logout } from "../services/auth";

export default function ProtectedRoute() {
  const token = useAuthStore((s) => s.accessToken);
  const setProfile = useAuthStore((s) => s.setProfile);
  const profile = useAuthStore((s) => s.profile);
  const [loading, setLoading] = useState(!profile);
  const { pathname } = useLocation();

  useEffect(() => {
    // Load user profile with roles and permissions
    if (token && !profile) {
      getCurrentUserInfo()
        .then((userInfo) => {
          setProfile({
            id: userInfo.id,
            email: userInfo.email,
            is_active: userInfo.is_active,
            is_superuser: userInfo.is_superuser,
            account_id: userInfo.account_id ?? null,
            roles: userInfo.roles || [],
            permissions: userInfo.permissions || [],
          });
        })
        .catch((err) => {
          console.error("Failed to load user profile:", err);
        })
        .finally(() => {
          setLoading(false);
        });
    } else if (profile) {
      setLoading(false);
    }
  }, [token, profile, setProfile]);

  if (!token) return <Navigate to="/login" replace />;

  if (loading) {
    return (
      <Box
        sx={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          height: "100vh",
        }}
      >
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box sx={{ display: "flex" }}>
      <Header />
      <Sidebar />
      <Box
        component="main"
        sx={{
          flexGrow: 1,
          pt: "64px", // fixed AppBar height
          minWidth: 0,
        }}
      >
        <AppBreadcrumbs />
        {profile && !profile.is_superuser && !profile.account_id && pathname !== "/account" ? (
          <NoAccountNotice email={profile.email} />
        ) : (
          // Pages are lazy-loaded. Without a boundary here, the app-wide one
          // swaps the whole screen (header, sidebar, open menus) for a
          // spinner on every first visit to a page. Keep the frame up and
          // show a thin bar instead.
          <Suspense fallback={<LinearProgress aria-label="Loading page" sx={{ mx: { xs: 2, sm: 3 } }} />}>
            <Outlet />
          </Suspense>
        )}
      </Box>
    </Box>
  );
}

/** Shown to a signed-in user who doesn't belong to any account yet: every
 * data endpoint refuses them (403), so explain what to do instead. */
function NoAccountNotice({ email }: { email?: string | null }) {
  return (
    <Box sx={{ p: { xs: 2, sm: 3 }, maxWidth: 720 }}>
      <Alert severity="info">
        <AlertTitle>You're not in an account yet</AlertTitle>
        You signed up to join an existing account. Ask that account's root
        user to add you on their Account page using your email
        {email ? ` (${email})` : ""}. Then sign out and back in.
        <br />
        <br />
        Want your own account instead? Sign up again with a different email
        and tick “root user of your own account”.
        <Box sx={{ mt: 2 }}>
          <Button
            variant="outlined"
            size="small"
            onClick={async () => {
              try {
                await logout();
              } finally {
                window.location.href = "/login";
              }
            }}
          >
            Sign out
          </Button>
        </Box>
      </Alert>
    </Box>
  );
}
