import { describe, expect, it } from "vitest";
import { resolveMemberIdentity } from "@engineering-notebook/shared";

describe("resolveMemberIdentity", () => {
  it("prefers member displayName and image over profile", () => {
    expect(
      resolveMemberIdentity(
        { uid: "u1", displayName: "Org Name", imageAssetId: "org-img", email: "a@b.c" },
        { displayName: "Profile Name", imageAssetId: "avatar" }
      )
    ).toEqual({
      displayName: "Org Name",
      imageAssetId: "org-img",
      useProfileAvatar: false,
    });
  });

  it("falls back to profile for legacy unset member rows", () => {
    expect(
      resolveMemberIdentity(
        { uid: "u1", email: "a@b.c" },
        { displayName: "Profile Name", imageAssetId: "avatar" }
      )
    ).toEqual({
      displayName: "Profile Name",
      useProfileAvatar: true,
    });
  });

  it("account profile name does not imply member override when member has its own name", () => {
    const member = { uid: "u1", displayName: "Org Override", email: "a@b.c" };
    const before = resolveMemberIdentity(member, {
      displayName: "Old Profile",
      imageAssetId: "avatar",
    });
    const after = resolveMemberIdentity(member, {
      displayName: "New Profile",
      imageAssetId: "avatar",
    });
    expect(before.displayName).toBe("Org Override");
    expect(after.displayName).toBe("Org Override");
  });
});
