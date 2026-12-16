import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import AppBreadcrumbs from "../components/AppBreadcrumbs";
import useTabParam from "../hooks/useTabParam";

jest.mock("../services/apis", () => ({
  getAPI: jest.fn(async (id: number) => ({ id, name: "Pattem", version: "1.0.0" })),
}));

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

const TABS = ["Overview", "Deployments", "Auth Policies"] as const;
function TabbedPage() {
  const [tab, setTab] = useTabParam(TABS);
  return (
    <div>
      <span data-testid="tab">{tab}</span>
      <button onClick={() => setTab(2)}>go-auth</button>
    </div>
  );
}

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AppBreadcrumbs />
      <Routes>
        <Route path="*" element={<><TabbedPage /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

const trail = () =>
  Array.from(screen.getByRole("navigation", { name: "Breadcrumb" }).querySelectorAll("li"))
    .filter((li) => !li.classList.contains("MuiBreadcrumbs-separator"))
    .map((li) => li.textContent);

describe("AppBreadcrumbs", () => {
  test("API detail with a tab: Home / APIs / <name> / <tab>, API name loaded", async () => {
    renderAt("/apis/1?tab=deployments");
    expect(await screen.findByText("Pattem")).toBeTruthy();
    expect(trail()).toEqual(["Home", "APIs", "Pattem", "Deployments"]);
    expect(screen.getByText("Deployments").getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Pattem").closest("a")?.getAttribute("href")).toBe("/apis/1");
    expect(screen.getByText("APIs").closest("a")?.getAttribute("href")).toBe("/apis");
  });

  test("clicking a crumb navigates", () => {
    renderAt("/api-keys");
    expect(trail()).toEqual(["Home", "API Keys"]);
    fireEvent.click(screen.getByText("Home"));
    expect(screen.getByTestId("where").textContent).toBe("/dashboard");
  });

  test("dashboard is just Home, and not a link", () => {
    renderAt("/dashboard");
    expect(trail()).toEqual(["Home"]);
    expect(screen.getByText("Home").closest("a")).toBeNull();
  });

  test("tab is read from and written to ?tab=", () => {
    renderAt("/mini-cloud?tab=deployments");
    expect(screen.getByTestId("tab").textContent).toBe("1");
    fireEvent.click(screen.getByText("go-auth"));
    expect(screen.getByTestId("where").textContent).toBe("/mini-cloud?tab=auth-policies");
    expect(trail()).toEqual(["Home", "Mini-Cloud", "Auth Policies"]);
  });
});
