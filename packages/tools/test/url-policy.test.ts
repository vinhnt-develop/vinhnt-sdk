import { describe, expect, it } from "vitest";
import { assertSafeFetchUrl, isPrivateOrReservedIp } from "../src/url-policy.js";

describe("isPrivateOrReservedIp", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "fe80::1",
    "fc00::1",
    "fd12::1",
    "::ffff:127.0.0.1",
    "2001:db8::1",
  ])("flags %s as private/reserved", (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "93.184.216.34",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ])("allows public %s", (ip) => {
    expect(isPrivateOrReservedIp(ip)).toBe(false);
  });
});

describe("assertSafeFetchUrl (SSRF guard)", () => {
  it("rejects non-http(s) schemes", async () => {
    await expect(assertSafeFetchUrl("file:///etc/passwd")).rejects.toThrow(/scheme/);
    await expect(assertSafeFetchUrl("ftp://example.com/x")).rejects.toThrow(/scheme/);
  });

  it("rejects loopback / metadata literals without DNS", async () => {
    await expect(assertSafeFetchUrl("http://127.0.0.1:8080")).rejects.toThrow(/private|reserved/);
    await expect(assertSafeFetchUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow(/private|reserved/);
    await expect(assertSafeFetchUrl("http://[::1]/")).rejects.toThrow(/private|reserved/);
  });

  it("rejects localhost", async () => {
    await expect(assertSafeFetchUrl("http://localhost:3000")).rejects.toThrow(/local/);
  });

  it("allows anything when private network is explicitly enabled", async () => {
    await expect(assertSafeFetchUrl("http://127.0.0.1", { allowPrivateNetwork: true }))
      .resolves.toBeInstanceOf(URL);
  });
});
