import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { MemoryRouter, Route, Routes as RRoutes } from "react-router-dom";

const apis = [
  { id: 1, name: "Users", version: "1.0.0", status: "active", description: "People", config: { routes: [{ path: "/users/{id}", method: "GET" }] } },
  { id: 2, name: "Orders", version: "2.0.0", status: "draft", description: "", config: {} },
];

const svc = {
  listAPIs: jest.fn(async (_q?: string) => apis),
  deleteAPI: jest.fn(async () => ({})),
  getAPI: jest.fn(async () => apis[0]),
  listDeployments: jest.fn(async () => [{ id: 9, api_id: 1, environment_id: 1, status: "deployed" }]),
  listAuthPolicies: jest.fn(async () => [{ id: 3, name: "keys", type: "apiKey", config: {} }]),
  listSchemas: jest.fn(async () => []),
  listRateLimits: jest.fn(async () => []),
  listBackendPools: jest.fn(async () => []),
  createRateLimit: jest.fn(async () => ({})),
  createAuthPolicy: jest.fn(async () => ({})),
};
jest.mock("../services/apis", () => ({
  ...jest.requireActual("../services/apis"),
  ...svc,
}));
jest.mock("../services/apiKeys", () => ({
  apiKeysService: { listEnvironments: jest.fn(async () => [{ id: 1, name: "Development", slug: "development" }]) },
}));
const gwRequest = jest.fn(async () => ({ status: 200, data: { ok: true } }));
jest.mock("../services/api", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  gatewayClient: { request: (...a: any[]) => (gwRequest as any)(...a) },
}));

import APIList from "../pages/Routes";
import APIDetail from "../pages/APIDetail";

beforeEach(() => jest.clearAllMocks());

describe("APIs list", () => {
  const renderList = () =>
    render(
      <MemoryRouter initialEntries={["/apis"]}>
        <RRoutes>
          <Route path="/apis" element={<APIList />} />
          <Route path="/apis/:id/edit" element={<div>edit page</div>} />
        </RRoutes>
      </MemoryRouter>,
    );

  test("search is debounced and sent to the server", async () => {
    renderList();
    await screen.findByText("Users");
    svc.listAPIs.mockClear();
    const box = screen.getByLabelText("Search APIs");
    fireEvent.change(box, { target: { value: "u" } });
    fireEvent.change(box, { target: { value: "us" } });
    fireEvent.change(box, { target: { value: "users get" } });
    expect(svc.listAPIs).not.toHaveBeenCalled();
    await waitFor(() => expect(svc.listAPIs).toHaveBeenCalledTimes(1));
    expect(svc.listAPIs.mock.calls[0][0]).toBe("users get");
  });

  test("edit needs exactly one row, delete one or more", async () => {
    renderList();
    await screen.findByText("Users");
    const edit = () => screen.getByRole("button", { name: /edit/i });
    const del = () => screen.getByRole("button", { name: /delete/i });
    expect(edit()).toBeDisabled();
    expect(del()).toBeDisabled();

    fireEvent.click(screen.getByText("Users")); // row click selects
    expect(edit()).toBeEnabled();
    expect(del()).toBeEnabled();

    fireEvent.click(screen.getByLabelText("Select Orders"));
    expect(edit()).toBeDisabled();
    expect(del()).toBeEnabled();
    expect(screen.getByText("2 selected")).toBeTruthy();

    fireEvent.click(del());
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(svc.deleteAPI).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Deleted 2 APIs.")).toBeTruthy();
  });

  test("edit opens the selected API", async () => {
    renderList();
    await screen.findByText("Users");
    fireEvent.click(screen.getByText("Users"));
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(await screen.findByText("edit page")).toBeTruthy();
  });

  test("description has its own column", async () => {
    renderList();
    await screen.findByText("Users");
    expect(screen.getByRole("columnheader", { name: "Description" })).toBeTruthy();
    expect(screen.getByText("People")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Edit" })).toBeNull();
  });
});

describe("API detail", () => {
  const renderDetail = (url = "/apis/1") =>
    render(
      <MemoryRouter initialEntries={[url]}>
        <RRoutes>
          <Route path="/apis/:id" element={<APIDetail />} />
        </RRoutes>
      </MemoryRouter>,
    );

  test("a form is emptied and closed on tab switch, and reopens empty", async () => {
    renderDetail("/apis/1?tab=rate-limits");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Default" } });
    fireEvent.click(screen.getByRole("tab", { name: "Schemas" }));
    fireEvent.click(screen.getByRole("tab", { name: "Rate Limits" }));
    expect(screen.queryByLabelText(/^Name/)).toBeNull(); // closed
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("");
  });

  test("cancel empties the form; required fields block saving", async () => {
    renderDetail("/apis/1?tab=rate-limits");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText(/^Limit/), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Name is required")).toBeTruthy();
    expect(screen.getByText(/between 1 and/)).toBeTruthy();
    expect(svc.createRateLimit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    expect((screen.getByLabelText(/^Limit/) as HTMLInputElement).value).toBe("100");
  });

  test("valid rate limit is sent with a name", async () => {
    renderDetail("/apis/1?tab=rate-limits");
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Default" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    });
    expect(svc.createRateLimit).toHaveBeenCalledWith(1, expect.objectContaining({ name: "Default", limit: 100, key_type: "global" }));
  });

  test("test panel: endpoint instead of method, required path param and key", async () => {
    renderDetail();
    await screen.findByText("Test via Gateway");
    expect(screen.queryByLabelText("Method")).toBeNull();
    await screen.findByLabelText(/^Endpoint/);
    const idField = await screen.findByLabelText(/^id/);
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("id is required")).toBeTruthy();
    expect(screen.getByText(/paste a key from API Keys/)).toBeTruthy();
    expect(gwRequest).not.toHaveBeenCalled();

    fireEvent.change(idField, { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/^API Key/), { target: { value: "k-123" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Test" }));
    });
    expect(gwRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        url: "/gw/1/users/2",
        params: { env: "development" },
        headers: { "X-API-Key": "k-123" },
      }),
    );
  });
});
