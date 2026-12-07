import { afterEach, expect, it, vi } from "vitest";
import { cloudApi } from "../src/lib/api/api";
import { LOCAL_RUBRICS_CHANGED } from "../src/lib/api/notebookEvents";

vi.mock("../src/lib/auth/client", () => ({ getIdToken: vi.fn().mockResolvedValue("token") }));
vi.mock("../src/lib/api/appConfig", () => ({ getAppConfigSync: () => ({ coreApiUrl: "http://core" }) }));
afterEach(() => vi.unstubAllGlobals());

it("fetches a fresh rubric list instead of reusing an older in-flight response", async () => {
  let finishOld!: (value: Response) => void;
  const oldResponse = new Promise<Response>((resolve) => { finishOld = resolve; });
  const fetchMock = vi.fn().mockReturnValueOnce(oldResponse).mockResolvedValueOnce(new Response(JSON.stringify([{ id: "restored" }])));
  vi.stubGlobal("fetch", fetchMock);
  const old = cloudApi.listRubrics("org", "notebook");
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const fresh = cloudApi.listRubrics("org", "notebook", { fresh: true });
  await expect(fresh).resolves.toEqual([{ id: "restored" }]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  finishOld(new Response("[]"));
  await expect(old).resolves.toEqual([]);
});

it("notifies the current tab only after a successful rubric restore", async () => {
  const target = new EventTarget();
  const listener = vi.fn();
  target.addEventListener(LOCAL_RUBRICS_CHANGED, listener);
  vi.stubGlobal("window", target);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ id: "r1" }))).mockResolvedValueOnce(new Response("error", { status: 500 })));
  await cloudApi.restoreRubric("org", "notebook", "r1");
  expect(listener).toHaveBeenCalledOnce();
  expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({ orgId: "org", notebookId: "notebook" });
  await expect(cloudApi.restoreRubric("org", "notebook", "r1")).rejects.toThrow();
  expect(listener).toHaveBeenCalledOnce();
});
