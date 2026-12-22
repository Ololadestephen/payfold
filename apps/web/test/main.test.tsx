// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
const render = vi.hoisted(() => vi.fn());
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render }) }));

it("boots the workspace on a Google return before rendering and leaves validation to Privy", async () => {
  vi.stubEnv("VITE_PRIVY_APP_ID", "test");
  const search = "?privy_oauth_state=sample&privy_oauth_provider=google";
  history.replaceState(null, "", "/" + search);
  render.mockImplementation(() => expect(location.hash).toBe("#/dashboard"));
  try {
    await import("../src/main");
    expect(render).toHaveBeenCalledOnce();
    expect(location.search).toBe(search);
  } finally {
    vi.unstubAllEnvs();
    history.replaceState(null, "", "/");
  }
});
