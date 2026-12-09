import { QueryObserver, onlineManager } from "@tanstack/react-query";
import { createQueryClient } from "./queryClient";

describe("createQueryClient", () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("lets a query fail while the browser is offline instead of pausing it", async () => {
    onlineManager.setOnline(false);
    const client = createQueryClient();
    const queryFn = jest.fn().mockRejectedValue(new Error("Network Error"));
    const observer = new QueryObserver(client, { queryKey: ["offline"], queryFn, retry: false });
    const unsubscribe = observer.subscribe(() => {});

    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const result = observer.getCurrentResult();
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(result.fetchStatus).toBe("idle");
    expect(result.status).toBe("error");
    unsubscribe();
    client.clear();
  });

  it("reloads on reconnect, which this network mode turns off unless asked", () => {
    const { queries } = createQueryClient().getDefaultOptions();
    expect(queries?.refetchOnReconnect).toBe(true);
  });
});
