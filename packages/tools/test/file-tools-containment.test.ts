import { describe, expect, it } from "vitest";
import { isWithinWorkspace } from "../src/file-tools.js";

describe("isWithinWorkspace", () => {
  const workspace = process.platform === "win32" ? "D:\\work\\project" : "/work/project";

  it("accepts the workspace root itself", () => {
    expect(isWithinWorkspace(workspace, workspace)).toBe(true);
  });

  it("accepts nested paths", () => {
    const nested = process.platform === "win32" ? "D:\\work\\project\\src\\a.ts" : "/work/project/src/a.ts";
    expect(isWithinWorkspace(nested, workspace)).toBe(true);
  });

  it("rejects sibling/parent escapes", () => {
    const outside = process.platform === "win32" ? "D:\\work\\other\\a.ts" : "/work/other/a.ts";
    expect(isWithinWorkspace(outside, workspace)).toBe(false);
    const parent = process.platform === "win32" ? "D:\\work" : "/work";
    expect(isWithinWorkspace(parent, workspace)).toBe(false);
  });

  it.skipIf(process.platform !== "win32")("rejects a different Windows drive", () => {
    // path.relative() returns an absolute path for different drives, which used
    // to be treated as "inside" because it has no leading "..".
    expect(isWithinWorkspace("C:\\Windows\\System32", workspace)).toBe(false);
  });
});
