/** @jest-environment jsdom */
/**
 * Every Dashboard filter has a name a screen reader announces (WCAG 1.3.1, 4.1.2): the two
 * date boxes had none, and the Status select button had none.
 * Run from frontend/: npx jest src/pages/Dashboard.labels.test.tsx
 */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import Dashboard from "./Dashboard";

const mockUser = { id: 1, role: "contributor" };
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => mockUser }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/hooks/useFilterOptions", () => ({
  useFilterOptions: () => ({
    colorOptions: [], shapeOptions: [], stateOptions: [], isLoading: false, error: null, refetch: jest.fn(),
  }),
}));
jest.mock("@/services/submissions", () => ({
  ...jest.requireActual("@/services/submissions"),
  listMySubmissions: jest.fn().mockResolvedValue({ items: [], incomplete: false }),
  listSubmissions: jest.fn().mockResolvedValue({ items: [], count: 0 }),
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

it("labels the date filters and names the Status select", async () => {
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Dashboard />
      </MemoryRouter>
    </TooltipProvider>,
  );

  expect((await screen.findByLabelText("Submission Date From")).tagName).toBe("INPUT");
  expect(screen.getByLabelText("Submission Date To").tagName).toBe("INPUT");
  expect(screen.getByRole("combobox", { name: "Status" })).toBeTruthy();
});
