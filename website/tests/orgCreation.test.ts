import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { canCreateOrganization, OrgCreationButton, orgCreationError } from "../src/components/org/OrgCreation";

describe("organization creation access", () => {
  it("shows the creation action only when permitted", () => {
    const onClick = () => {};
    expect(renderToStaticMarkup(createElement(OrgCreationButton, { canCreate: false, onClick }))).toBe("");
    expect(renderToStaticMarkup(createElement(OrgCreationButton, { canCreate: true, onClick }))).toContain("Create organization");
  });

  it("allows only service administrators to create organizations", () => {
    expect(canCreateOrganization({ platformRole: "service_admin" })).toBe(true);
    expect(canCreateOrganization({ platformRole: "admin" })).toBe(false);
    expect(canCreateOrganization({})).toBe(false);
    expect(canCreateOrganization(null)).toBe(false);
  });

  it("explains permission errors while preserving other failures", () => {
    const forbidden = Object.assign(new Error('403 {"error":"forbidden"}'), { status: 403 });
    expect(orgCreationError(forbidden)).toContain("Only service administrators can create organizations");
    expect(orgCreationError(new Error("Network unavailable"))).toBe("Network unavailable");
  });
});
