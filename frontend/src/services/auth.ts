import api from "./api";
import { getAuthStore } from "../hooks/useAuth";
import type { UserWithRoles } from "./users";

export async function login(email: string, password: string) {
  const resp = await api.post(
    `/auth/login`,
    { email, password },
    { withCredentials: true },
  );
  const data = resp.data;
  if (data.access_token) {
    const store = getAuthStore();
    store.setTokens(data.access_token, data.refresh_token || null);
  }
  return data;
}

export async function logout() {
  const store = getAuthStore();
  try {
    // ask backend to clear refresh cookie if it manages cookies
    await api.post(`/auth/logout`, {}, { withCredentials: true });
  } finally {
    store.clearAuth();
  }
}

/**
 * Get current authenticated user information from /auth/me endpoint.
 * Returns comprehensive user data including roles and permissions.
 * Used for initial authentication check in App.tsx.
 */
export async function me(): Promise<UserWithRoles> {
  const resp = await api.get(`/auth/me`, { withCredentials: true });
  return resp.data;
}

/**
 * @deprecated Use me() instead. This was a duplicate calling the same /auth/me endpoint.
 */
export const getCurrentUserInfo = me;

export async function register(
  email: string,
  password: string,
  meta?: {
    firstName?: string;
    lastName?: string;
    /** Create a new account with this user as its root (owner). */
    createAccount?: boolean;
    accountName?: string;
  },
) {
  const body: any = { email, password };
  if (meta) {
    if (meta.firstName) body.first_name = meta.firstName;
    if (meta.lastName) body.last_name = meta.lastName;
    body.create_account = !!meta.createAccount;
    if (meta.createAccount && meta.accountName) body.account_name = meta.accountName;
  }
  const resp = await api.post(`/auth/register`, body);
  return resp.data;
}

/** Whether an email can still be used to sign up (server is rate limited). */
export async function checkEmailAvailable(
  email: string,
  signal?: AbortSignal,
): Promise<{ valid: boolean; available: boolean }> {
  const resp = await api.get(`/auth/email-available`, { params: { email }, signal });
  return resp.data;
}

export async function resetPassword(email: string) {
  const resp = await api.post(`/auth/reset-password`, { email });
  return resp.data;
}

export async function verifyOtp(otp: string) {
  const resp = await api.post(`/auth/verify-otp`, { otp });
  return resp.data;
}
