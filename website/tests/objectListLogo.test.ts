import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ getOrg: vi.fn(), getOrgAssetUrl: vi.fn(), getAssetUrl: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ cloudApi: api }));

import { resolveObjectLogo } from "../src/components/shell/ObjectListRow";

beforeEach(() => vi.resetAllMocks());

describe("organization and notebook list logos", () => {
  it("looks up an organization logo when the membership summary omits it", async () => {
    api.getOrg.mockResolvedValue({ publicPage: { logoAssetId: "logo" } });
    api.getOrgAssetUrl.mockResolvedValue({ url: "https://storage.test/org" });
    expect(await resolveObjectLogo("organization", "org")).toBe("https://storage.test/org");
    expect(api.getOrgAssetUrl).toHaveBeenCalledWith("org", "logo");
  });

  it("uses notebook-scoped assets and skips missing notebook logos", async () => {
    api.getAssetUrl.mockResolvedValue({ url: "https://storage.test/notebook" });
    expect(await resolveObjectLogo("notebook", "org", "notebook", "logo")).toBe("https://storage.test/notebook");
    expect(api.getAssetUrl).toHaveBeenCalledWith("org", "notebook", "logo");
    expect(await resolveObjectLogo("notebook", "org", "notebook")).toBeUndefined();
    expect(api.getAssetUrl).toHaveBeenCalledTimes(1);
  });

  it("does not request an asset when an organization has no logo", async () => {
    api.getOrg.mockResolvedValue({});
    expect(await resolveObjectLogo("organization", "org")).toBeUndefined();
    expect(api.getOrgAssetUrl).not.toHaveBeenCalled();
  });
});
