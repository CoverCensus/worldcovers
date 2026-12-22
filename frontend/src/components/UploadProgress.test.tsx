/** @jest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { UploadProgress } from "./UploadProgress";

it("shows nothing, and says nothing, when no send is going", () => {
  render(<UploadProgress percent={null} />);
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.getByTestId("upload-progress-spoken").textContent).toBe("");
});

it("shows how far the send has got", () => {
  render(<UploadProgress percent={42} />);
  const bar = screen.getByRole("progressbar", { name: "Sending pictures" }) as HTMLProgressElement;
  expect(bar.value).toBe(42);
  expect(screen.getByText("Sending pictures: 42%")).toBeTruthy();
});

it("tells a screen reader at the start, half way and at the end only", () => {
  const { rerender } = render(<UploadProgress percent={3} />);
  const spoken = () => screen.getByTestId("upload-progress-spoken").textContent;
  expect(spoken()).toBe("Sending pictures.");
  rerender(<UploadProgress percent={30} />);
  expect(spoken()).toBe("Sending pictures.");
  rerender(<UploadProgress percent={61} />);
  expect(spoken()).toBe("Sending pictures: half way.");
  rerender(<UploadProgress percent={100} />);
  expect(spoken()).toBe("Pictures sent. Waiting for the server to answer.");
});
