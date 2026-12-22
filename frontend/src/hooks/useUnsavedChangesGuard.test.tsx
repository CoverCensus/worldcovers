/** @jest-environment jsdom */
import { act, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useNavigate } from "react-router-dom";

import { runWhenSafeToLeave } from "@/lib/leaveGuard";
import { TestRouter } from "@/test/TestRouter";
import { useUnsavedChangesGuard } from "./useUnsavedChangesGuard";

// Stands in for the server call between a successful submit and its navigation
// (Submit & Approve awaits the approval after the submission is saved).
let finishSlowSave: () => void = () => {};

function Form({ ready = true }: { ready?: boolean }) {
  const [town, setTown] = useState("");
  const navigate = useNavigate();
  const guard = useUnsavedChangesGuard({ snapshot: town, ready, description: "Not saved." });
  return (
    <div {...guard.interactionProps}>
      {guard.dialog}
      <input aria-label="Town" value={town} onChange={(e) => setTown(e.target.value)} />
      <button onClick={() => navigate("/elsewhere")}>Go elsewhere</button>
      <button onClick={() => navigate(-1)}>History back</button>
      <button onClick={() => guard.allowLeaving()}>Save that does not navigate</button>
      <button
        onClick={() => {
          guard.allowLeaving();
          navigate("/elsewhere");
        }}
      >
        Save
      </button>
      <button
        onClick={async () => {
          guard.allowLeaving();
          await new Promise<void>((resolve) => {
            finishSlowSave = resolve;
          });
          navigate("/elsewhere");
        }}
      >
        Save slowly
      </button>
    </div>
  );
}

// Stands in for the menu's Log out: outside the form, and not a navigation
// until the action itself runs.
function LogOut() {
  const navigate = useNavigate();
  return <button onClick={() => runWhenSafeToLeave(() => navigate("/elsewhere"))}>Log out</button>;
}

function renderForm() {
  render(
    <TestRouter initialEntries={["/elsewhere", "/form"]}>
      <LogOut />
      <Routes>
        <Route path="/form" element={<Form />} />
        <Route path="/elsewhere" element={<p>Elsewhere</p>} />
      </Routes>
    </TestRouter>,
  );
  return userEvent.setup();
}

describe("useUnsavedChangesGuard", () => {
  it("lets an untouched form go without asking", async () => {
    const user = renderForm();
    await user.click(screen.getByRole("button", { name: "Go elsewhere" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("asks before leaving a form with input, and stays when told to", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "Huntsville");
    await user.click(screen.getByRole("button", { name: "Go elsewhere" }));

    expect(await screen.findByRole("alertdialog", { name: "Leave this page?" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Stay on this page" }));

    expect(screen.queryByText("Elsewhere")).toBeNull();
    expect((screen.getByLabelText("Town") as HTMLInputElement).value).toBe("Huntsville");
  });

  it("leaves when the person confirms", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "Huntsville");
    await user.click(screen.getByRole("button", { name: "Go elsewhere" }));
    await user.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  // A Back or Forward step is carried out a moment after proceed(); closing the
  // dialog must not cancel it (it once did, trapping the person on the form).
  it("leaves on the browser's Back step when the person confirms", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "Huntsville");
    await user.click(screen.getByRole("button", { name: "History back" }));
    await user.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("gives focus back to where it was when the person stays", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "Huntsville");
    await user.click(screen.getByRole("button", { name: "Go elsewhere" }));
    await user.click(await screen.findByRole("button", { name: "Stay on this page" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Go elsewhere" }));
  });

  it("protects input that arrives with no click or key press (paste from a menu, dictation)", async () => {
    const user = renderForm();
    const town = screen.getByLabelText("Town");
    town.focus();
    fireEvent.change(town, { target: { value: "Huntsville" } });
    await user.click(screen.getByRole("button", { name: "Go elsewhere" }));
    expect(await screen.findByRole("alertdialog", { name: "Leave this page?" })).toBeTruthy();
  });

  it("asks before an action that is not a navigation (Log out), and runs it only on Leave", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "Huntsville");

    await user.click(screen.getByRole("button", { name: "Log out" }));
    await user.click(await screen.findByRole("button", { name: "Stay on this page" }));
    expect(screen.queryByText("Elsewhere")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Log out" }));
    await user.click(await screen.findByRole("button", { name: "Leave without saving" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("runs Log out straight away when nothing has been entered", async () => {
    const user = renderForm();
    await user.click(screen.getByRole("button", { name: "Log out" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("protects input again when a save allowed leaving but the person kept typing", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "Hunts");
    await user.click(screen.getByRole("button", { name: "Save that does not navigate" }));
    await user.type(screen.getByLabelText("Town"), "ville");
    await user.click(screen.getByRole("button", { name: "Go elsewhere" }));
    expect(await screen.findByRole("alertdialog", { name: "Leave this page?" })).toBeTruthy();
  });

  it("does not ask once the input is typed back out", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "H");
    await user.clear(screen.getByLabelText("Town"));
    await user.click(screen.getByRole("button", { name: "Go elsewhere" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("does not ask after a save", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "Huntsville");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("does not ask when the person clicks or types between a successful save and its navigation", async () => {
    const user = renderForm();
    await user.type(screen.getByLabelText("Town"), "Huntsville");
    await user.click(screen.getByRole("button", { name: "Save slowly" }));
    await user.click(screen.getByLabelText("Town"));
    await user.keyboard("{Shift}");
    await act(async () => finishSlowSave());
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("makes the browser ask before the tab is closed, only while there is input", async () => {
    const user = renderForm();
    const untouched = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(untouched);
    expect(untouched.defaultPrevented).toBe(false);

    await user.type(screen.getByLabelText("Town"), "Huntsville");
    const withInput = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(withInput);
    expect(withInput.defaultPrevented).toBe(true);
  });
});
