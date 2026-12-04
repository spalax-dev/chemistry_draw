import { describe, expect, it } from "vitest";

import { documentView } from "./documentView";
import { createTab } from "./tabs";

describe("documentView", () => {
  it("maps a saved tab's path, name and dirty flag onto the document state", () => {
    const tab = createTab("tab-1", {
      path: "/docs/benzene.ket",
      name: "benzene",
      dirty: true,
    });

    expect(documentView(tab)).toEqual({
      path: "/docs/benzene.ket",
      name: "benzene",
      format: "ket",
      dirty: true,
    });
  });

  it("keeps a new tab path-less, unnamed and clean", () => {
    expect(documentView(createTab("tab-1"))).toEqual({
      path: null,
      name: null,
      format: "ket",
      dirty: false,
    });
  });

  it("always reports the .ket document format", () => {
    expect(documentView(createTab("tab-1", { path: "/docs/a.ket" })).format).toBe("ket");
  });
});
