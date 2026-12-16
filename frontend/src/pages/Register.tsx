import { useEffect, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import { checkEmailAvailable, login, me, register } from "../services/auth";
import useAuthStore from "../hooks/useAuth";
import useDebouncedValue from "../hooks/useDebouncedValue";
import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  IconButton,
  InputAdornment,
  Link,
  Paper,
  TextField,
  Typography,
} from "@mui/material";
import {
  CheckCircle as CheckCircleIcon,
  Visibility,
  VisibilityOff,
} from "@mui/icons-material";
import Notice from "../components/Notice";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MIN_PASSWORD = 8;

type EmailState = "idle" | "checking" | "available" | "taken" | "invalid" | "unknown";

/** Eye button that toggles a password field between hidden and shown. */
function RevealButton({ shown, onToggle, what }: { shown: boolean; onToggle: () => void; what: string }) {
  return (
    <InputAdornment position="end">
      <IconButton
        aria-label={shown ? `Hide ${what}` : `Show ${what}`}
        onClick={onToggle}
        onMouseDown={(e) => e.preventDefault()}
        edge="end"
      >
        {shown ? <VisibilityOff /> : <Visibility />}
      </IconButton>
    </InputAdornment>
  );
}

export default function Register() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  // Off by default: most people sign up to join someone else's account
  const [createAccount, setCreateAccount] = useState(false);
  const [accountName, setAccountName] = useState("");
  const navigate = useNavigate();
  const setProfile = useAuthStore((s) => s.setProfile);

  // ── Email must be unique: checked on the server as typing pauses ─────────
  const [emailState, setEmailState] = useState<EmailState>("idle");
  const debouncedEmail = useDebouncedValue(email.trim(), 400);
  useEffect(() => {
    if (!debouncedEmail) return setEmailState("idle");
    if (!EMAIL_RE.test(debouncedEmail)) return setEmailState("invalid");
    const ctrl = new AbortController();
    setEmailState("checking");
    checkEmailAvailable(debouncedEmail, ctrl.signal)
      .then((r) => setEmailState(!r.valid ? "invalid" : r.available ? "available" : "taken"))
      .catch(() => !ctrl.signal.aborted && setEmailState("unknown"));
    return () => ctrl.abort();
  }, [debouncedEmail]);

  // ── Field errors ─────────────────────────────────────────────────────────
  const errors = {
    email: !email.trim()
      ? "Email is required"
      : !EMAIL_RE.test(email.trim())
        ? "Enter a valid email"
        : emailState === "taken"
          ? "This email is already registered. Sign in instead."
          : "",
    password: !password
      ? "Password is required"
      : password.length < MIN_PASSWORD
        ? `At least ${MIN_PASSWORD} characters`
        : "",
    confirm: !confirmPassword
      ? "Confirm your password"
      : confirmPassword !== password
        ? "Passwords don't match"
        : "",
    terms: acceptedTerms ? "" : "Please accept the Terms of Use",
  };
  const shown = (k: keyof typeof errors) => (submitted || touched[k] ? errors[k] : "");
  const blur = (k: string) => () => setTouched((t) => ({ ...t, [k]: true }));

  const emailHelper =
    shown("email") ||
    (emailState === "checking"
      ? "Checking…"
      : emailState === "available"
        ? "Email is available"
        : emailState === "unknown"
          ? "Couldn't check right now; we'll check when you register"
          : " ");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    setError(null);
    if (Object.values(errors).some(Boolean) || emailState === "checking") return;
    try {
      setLoading(true);
      await register(email.trim(), password, {
        firstName,
        lastName,
        createAccount,
        accountName: accountName.trim() || undefined,
      });
    } catch (err: any) {
      if (err?.response?.status === 409) {
        setEmailState("taken");
        setTouched((t) => ({ ...t, email: true }));
      } else {
        setError(err?.response?.data?.detail || "Registration failed. Please try again.");
      }
      setLoading(false);
      return;
    }
    try {
      const loginResp = await login(email.trim(), password);
      if (loginResp?.access_token) {
        const js = await me();
        setProfile({
          id: js.id,
          email: js.email,
          is_active: js.is_active,
          is_superuser: js.is_superuser,
          account_id: js.account_id ?? null,
          roles: js.roles || [],
          permissions: js.permissions || [],
        });
        localStorage.setItem("remember", "1");
        localStorage.setItem("-princem", btoa(email.trim()));
        navigate("/dashboard");
        return;
      }
    } catch (_) {
      // fall through to the sign-in page
    } finally {
      setLoading(false);
    }
    navigate("/login");
  }

  return (
    // Centred on both axes; scrolls normally when the screen is short
    <Box
      sx={{
        minHeight: "100svh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        px: 2,
        py: { xs: 3, sm: 4 },
        bgcolor: "background.default",
      }}
    >
      <Paper
        elevation={0}
        sx={{
          width: "100%",
          maxWidth: 520,
          p: { xs: 2.5, sm: 4 },
          border: 1,
          borderColor: "divider",
          borderRadius: 2,
        }}
      >
        <Typography variant="h5" component="h1" fontWeight={700}>
          Create your account
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Already have one?{" "}
          <Link component={RouterLink} to="/login">
            Sign in
          </Link>
        </Typography>

        <Notice show={error} severity="error" sx={{ mt: 2 }}>
          {error}
        </Notice>

        <Box component="form" noValidate onSubmit={submit} sx={{ display: "grid", gap: 1.5, mt: 2.5 }}>
          <Box sx={{ display: "flex", gap: 1.5, flexDirection: { xs: "column", sm: "row" } }}>
            <TextField
              id="register-first-name"
              label="First name"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              autoComplete="given-name"
              fullWidth
            />
            <TextField
              id="register-last-name"
              label="Last name"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              autoComplete="family-name"
              fullWidth
            />
          </Box>

          <TextField
            id="register-email"
            label="Email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={blur("email")}
            autoComplete="email"
            error={!!shown("email") || emailState === "taken"}
            helperText={emailState === "taken" ? errors.email : emailHelper}
            FormHelperTextProps={{ sx: emailState === "available" && !shown("email") ? { color: "success.main" } : undefined }}
            InputProps={{
              endAdornment:
                emailState === "checking" ? (
                  <InputAdornment position="end">
                    <CircularProgress size={18} aria-label="Checking email" />
                  </InputAdornment>
                ) : emailState === "available" ? (
                  <InputAdornment position="end">
                    <CheckCircleIcon color="success" fontSize="small" />
                  </InputAdornment>
                ) : undefined,
            }}
            fullWidth
          />

          <TextField
            id="register-password"
            label="Password"
            type={showPassword ? "text" : "password"}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={blur("password")}
            autoComplete="new-password"
            error={!!shown("password")}
            helperText={shown("password") || `At least ${MIN_PASSWORD} characters`}
            InputProps={{
              endAdornment: (
                <RevealButton shown={showPassword} onToggle={() => setShowPassword((v) => !v)} what="password" />
              ),
            }}
            fullWidth
          />

          <TextField
            id="register-confirm-password"
            label="Confirm password"
            type={showConfirm ? "text" : "password"}
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            onBlur={blur("confirm")}
            autoComplete="new-password"
            error={!!shown("confirm")}
            helperText={shown("confirm") || " "}
            InputProps={{
              endAdornment: (
                <RevealButton shown={showConfirm} onToggle={() => setShowConfirm((v) => !v)} what="confirm password" />
              ),
            }}
            fullWidth
          />

          <Box
            sx={{
              border: 1,
              borderColor: createAccount ? "primary.main" : "divider",
              borderRadius: 1,
              p: 1.5,
            }}
          >
            <FormControlLabel
              sx={{ alignItems: "flex-start", m: 0 }}
              control={
                <Checkbox
                  id="register-create-account"
                  sx={{ pt: 0.25 }}
                  checked={createAccount}
                  onChange={(e) => setCreateAccount(e.target.checked)}
                  inputProps={{ "aria-describedby": "root-help" }}
                />
              }
              label={<Typography fontWeight={600}>Do you want to be the root user of your own account?</Typography>}
            />
            <Typography id="root-help" variant="body2" color="text.secondary" sx={{ pl: 4.5 }}>
              {createAccount
                ? "Yes: we create a new account and you become its root user for good. You can add other people by email. Your APIs, keys and secrets are private to this account."
                : "No (default): you'll join an existing account. After signing up, ask that account's root user to add you by your email."}
            </Typography>
            {createAccount && (
              <TextField
                id="register-account-name"
                label="Account name (optional)"
                placeholder="e.g. Acme Corp"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                size="small"
                fullWidth
                sx={{ mt: 1.5 }}
                inputProps={{ maxLength: 255 }}
              />
            )}
          </Box>

          <Box>
            <FormControlLabel
              control={
                <Checkbox
                  id="register-terms"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                />
              }
              label="I accept the Terms of Use"
            />
            {shown("terms") && (
              <Typography variant="caption" color="error" display="block">
                {errors.terms}
              </Typography>
            )}
          </Box>

          <Button type="submit" variant="contained" disabled={loading} sx={{ py: 1.4, fontWeight: 700 }}>
            {loading ? "Creating account…" : "Create account"}
          </Button>
        </Box>
      </Paper>
    </Box>
  );
}
