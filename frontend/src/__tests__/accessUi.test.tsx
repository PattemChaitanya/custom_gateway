import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const authz = {
  getUserRoles: jest.fn(),
  setUserRoles: jest.fn(),
};
jest.mock("../services/authorizers", () => ({
  __esModule: true,
  default: authz,
}));
const auth = {
  checkEmailAvailable: jest.fn(),
  register: jest.fn(),
  login: jest.fn(),
  me: jest.fn(),
};
jest.mock("../services/auth", () => auth);

import Notice from "../components/Notice";
import AssignRoleDialog from "../pages/Authorizers/AssignRoleDialog";
import Register from "../pages/Register";

const roles = [
  { id: 1, name: "admin", permissions: ["*"], scope: "platform", created_at: "" },
  { id: 2, name: "developer", permissions: [], scope: "platform", created_at: "" },
  { id: 5, name: "owner", permissions: [], scope: "platform", created_at: "" },
  { id: 9, name: "qa", permissions: ["report:export"], scope: "custom", account_id: 1, created_at: "" },
] as any[];

beforeEach(() => jest.clearAllMocks());

describe("Notice", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test("hides itself after its time and can be closed early", () => {
    const onClose = jest.fn();
    const { rerender } = render(<Notice show="Saved" onClose={onClose}>Saved</Notice>);
    expect(screen.getByText("Saved")).toBeTruthy();
    act(() => jest.advanceTimersByTime(4100));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<Notice show="Saved again">Saved again</Notice>);
    expect(screen.getByText("Saved again")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    act(() => jest.advanceTimersByTime(500));
    expect(screen.queryByText("Saved again")).toBeNull();
  });

  test("errors stay longer than successes", () => {
    const onClose = jest.fn();
    render(<Notice show="Boom" severity="error" onClose={onClose}>Boom</Notice>);
    act(() => jest.advanceTimersByTime(5000));
    expect(onClose).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(3100));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("Assign roles dialog", () => {
  const open = (user: any, isSuperuser = false) =>
    render(
      <AssignRoleDialog open user={user} roles={roles} isSuperuser={isSuperuser} onClose={() => {}} onSaved={() => {}} />,
    );

  test("current roles are pre-selected and saved as a set", async () => {
    authz.getUserRoles.mockResolvedValue([roles[1], roles[3]]);
    authz.setUserRoles.mockResolvedValue([roles[1], roles[3], roles[2]]);
    open({ id: 7, email: "m@x.io" });
    const select = await screen.findByRole("combobox");
    await waitFor(() => expect(within(select).getByText("developer")).toBeTruthy());
    expect(within(select).getByText("qa")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save roles" })).toBeDisabled(); // unchanged

    fireEvent.mouseDown(select);
    const list = await screen.findByRole("listbox");
    expect(within(list).getByText("Custom roles (this account)")).toBeTruthy();
    // admin is platform-only for non-superusers
    expect(within(list).getByText("admin").closest("li")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(list).getByText("owner"));
    fireEvent.keyDown(list, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Save roles" }));
    await waitFor(() => expect(authz.setUserRoles).toHaveBeenCalledWith(7, [2, 9, 5]));
  });

  test("the account root keeps the owner role", async () => {
    authz.getUserRoles.mockResolvedValue([roles[2]]);
    open({ id: 3, email: "root@x.io", is_root: true });
    const select = await screen.findByRole("combobox");
    await waitFor(() => expect(within(select).getByText("owner")).toBeTruthy());
    fireEvent.mouseDown(select);
    const list = await screen.findByRole("listbox");
    expect(within(list).getByText("owner").closest("li")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(/always keep the owner role/)).toBeTruthy();
  });
});

describe("Register", () => {
  const renderPage = () =>
    render(
      <MemoryRouter>
        <Register />
      </MemoryRouter>,
    );

  test("root user is off by default", () => {
    renderPage();
    expect(screen.getByRole("checkbox", { name: /root user of your own account/ })).not.toBeChecked();
  });

  test("passwords can be shown and hidden", () => {
    renderPage();
    const pw = screen.getByLabelText(/^Password/) as HTMLInputElement;
    const confirm = screen.getByLabelText(/^Confirm password/) as HTMLInputElement;
    expect(pw.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(pw.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(pw.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show confirm password" }));
    expect(confirm.type).toBe("text");
  });

  test("a taken email is reported while typing and blocks sign-up", async () => {
    auth.checkEmailAvailable.mockResolvedValue({ valid: true, available: false });
    renderPage();
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "taken@x.io" } });
    expect(await screen.findByText(/already registered/, {}, { timeout: 2000 })).toBeTruthy();
    expect(auth.checkEmailAvailable).toHaveBeenCalledTimes(1);
    expect(auth.checkEmailAvailable.mock.calls[0][0]).toBe("taken@x.io");

    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "longenough1" } });
    fireEvent.change(screen.getByLabelText(/^Confirm password/), { target: { value: "longenough1" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Terms/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(auth.register).not.toHaveBeenCalled();
  });

  test("mismatched passwords are caught", async () => {
    auth.checkEmailAvailable.mockResolvedValue({ valid: true, available: true });
    renderPage();
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "new@x.io" } });
    expect(await screen.findByText("Email is available", {}, { timeout: 2000 })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "longenough1" } });
    fireEvent.change(screen.getByLabelText(/^Confirm password/), { target: { value: "different1" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Terms/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByText("Passwords don't match")).toBeTruthy();
    expect(auth.register).not.toHaveBeenCalled();
  });
});
