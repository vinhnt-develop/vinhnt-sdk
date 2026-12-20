import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { NetworkError } from "@vinhnt-sdk/schema";

/** Options for {@link assertSafeFetchUrl} / {@link safeFetch}. */
export interface UrlPolicyOptions {
  /**
   * Allow loopback/private/link-local destinations. Default `false`:
   * a `web_fetch` tool must not become an SSRF primitive or a metadata
   * service / intranet exfiltration channel when the model is injected.
   */
  readonly allowPrivateNetwork?: boolean;
  /** Maximum number of redirects followed (default 5). */
  readonly maxRedirects?: number;
}

/** Parse an IPv4 literal into 4 bytes, or `null`. */
function ipv4Bytes(address: string): [number, number, number, number] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums as [number, number, number, number];
}

/**
 * True for loopback, private, link-local, CGNAT, multicast, documentation and
 * other non-public addresses (IPv4 + IPv6, including IPv4-mapped IPv6).
 */
export function isPrivateOrReservedIp(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "").toLowerCase();

  const mapped = bare.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateOrReservedIp(mapped[1]!);

  const v4 = ipv4Bytes(bare);
  if (v4) {
    const [a, b, c] = v4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // private
    if (a === 127) return true; // loopback
    if (a === 169 && b === 254) return true; // link-local + cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true; // private
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }

  if (isIP(bare) === 6) {
    if (bare === "::" || bare === "::1") return true;
    if (bare.startsWith("fc") || bare.startsWith("fd")) return true; // unique local
    if (/^fe[89ab]/.test(bare)) return true; // link-local
    if (bare.startsWith("ff")) return true; // multicast
    if (bare.startsWith("2001:db8")) return true; // documentation
    return false;
  }

  return false;
}

/**
 * Validate a URL for outbound fetching: http(s) only, and every resolved
 * address must be public (unless `allowPrivateNetwork`).
 */
export async function assertSafeFetchUrl(url: string, options: UrlPolicyOptions = {}): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new NetworkError(`Invalid URL: ${url}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new NetworkError(`Blocked URL scheme "${parsed.protocol}" (only http/https are allowed)`);
  }

  if (options.allowPrivateNetwork) return parsed;

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");

  if (isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new NetworkError(`Blocked private/reserved address: ${hostname}`);
    }
    return parsed;
  }

  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new NetworkError(`Blocked local hostname: ${hostname}`);
  }

  let addresses: { address: string }[];
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new NetworkError(`Cannot resolve host: ${hostname}`);
  }
  if (addresses.length === 0) {
    throw new NetworkError(`Cannot resolve host: ${hostname}`);
  }
  for (const { address } of addresses) {
    if (isPrivateOrReservedIp(address)) {
      throw new NetworkError(`Blocked ${hostname} → private/reserved address ${address}`);
    }
  }

  return parsed;
}

/**
 * `fetch` with SSRF protection on the initial URL and on every redirect hop.
 * Only GET-style requests are followed across redirects (the `web_fetch` use).
 */
export async function safeFetch(
  url: string,
  init: RequestInit = {},
  options: UrlPolicyOptions = {},
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 5;
  let current = url;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeFetchUrl(current, options);
    const response = await fetch(current, { ...init, redirect: "manual" });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return response;
      current = new URL(location, current).toString();
      continue;
    }
    return response;
  }

  throw new NetworkError(`Too many redirects (>${maxRedirects})`);
}
