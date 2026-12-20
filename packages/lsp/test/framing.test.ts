import { describe, expect, it } from "vitest";
import { encodeLspFrame, parseLspFrames } from "../src/framing.js";

describe("LSP framing", () => {
  it("parses a complete frame", () => {
    const frame = encodeLspFrame({ jsonrpc: "2.0", id: 1, result: { ok: true } });
    const { messages, rest } = parseLspFrames(frame);

    expect(messages).toEqual([{ jsonrpc: "2.0", id: 1, result: { ok: true } }]);
    expect(rest.length).toBe(0);
  });

  it("uses byte length, not string length, for UTF-8 bodies", () => {
    const payload = { jsonrpc: "2.0", method: "text", params: { text: "xin chào ⚡" } };
    const frame = encodeLspFrame(payload);
    const headerEnd = frame.indexOf("\r\n\r\n");
    const header = frame.subarray(0, headerEnd).toString("ascii");
    const json = JSON.stringify(payload);

    expect(header).toContain(`Content-Length: ${Buffer.byteLength(json, "utf8")}`);
    expect(Buffer.byteLength(json, "utf8")).not.toBe(json.length);

    const { messages } = parseLspFrames(frame);
    expect(messages).toEqual([payload]);
  });

  it("keeps partial frames in rest until the remaining bytes arrive", () => {
    const frame = encodeLspFrame({ jsonrpc: "2.0", id: 2, result: "done" });
    const split = Math.floor(frame.length / 2);

    const first = parseLspFrames(frame.subarray(0, split));
    expect(first.messages).toEqual([]);
    expect(first.rest.length).toBe(split);

    const second = parseLspFrames(Buffer.concat([first.rest, frame.subarray(split)]));
    expect(second.messages).toEqual([{ jsonrpc: "2.0", id: 2, result: "done" }]);
    expect(second.rest.length).toBe(0);
  });

  it("parses multiple frames in one chunk", () => {
    const chunk = Buffer.concat([
      encodeLspFrame({ jsonrpc: "2.0", id: 1, result: "a" }),
      encodeLspFrame({ jsonrpc: "2.0", id: 2, result: "b" }),
    ]);

    const { messages, rest } = parseLspFrames(chunk);
    expect(messages).toHaveLength(2);
    expect(rest.length).toBe(0);
  });

  it("skips malformed JSON bodies but keeps the stream in sync", () => {
    const bad = Buffer.from("Content-Length: 3\r\n\r\n{bad", "ascii");
    const good = encodeLspFrame({ jsonrpc: "2.0", id: 3, result: "ok" });

    const { messages } = parseLspFrames(Buffer.concat([bad, good]));
    expect(messages).toEqual([{ jsonrpc: "2.0", id: 3, result: "ok" }]);
  });
});
