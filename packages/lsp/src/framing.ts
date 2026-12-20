/**
 * LSP / JSON-RPC framing (`Content-Length` header + UTF-8 body).
 *
 * Framing is byte-oriented: headers are ASCII, the body is UTF-8 and its
 * length is a **byte** count, not a JavaScript string length. Parsing line by
 * line with `readline` is wrong because readline strips the CRLF terminators
 * the header parser depends on.
 */

/** Result of consuming a byte buffer. */
export interface ParsedFrames {
  /** Fully received, JSON-decoded messages (malformed bodies are skipped). */
  readonly messages: readonly unknown[];
  /** Unconsumed bytes (partial header or body) to prepend to the next chunk. */
  readonly rest: Buffer;
}

/**
 * Extract every complete LSP message from `buffer`.
 *
 * Incomplete trailing data is returned as `rest` so the caller can concatenate
 * it with the next stdout chunk.
 */
export function parseLspFrames(buffer: Buffer): ParsedFrames {
  const messages: unknown[] = [];
  let rest = buffer;

  for (;;) {
    const headerEnd = rest.indexOf("\r\n\r\n");
    if (headerEnd === -1) break;

    const header = rest.subarray(0, headerEnd).toString("ascii");
    const match = header.match(/Content-Length:\s*(\d+)/i);
    if (!match) {
      // Malformed header block: drop it instead of looping forever.
      rest = rest.subarray(headerEnd + 4);
      continue;
    }

    const contentLength = Number.parseInt(match[1]!, 10);
    const contentStart = headerEnd + 4;
    if (rest.length < contentStart + contentLength) break; // wait for more bytes

    const body = rest.subarray(contentStart, contentStart + contentLength).toString("utf8");
    rest = rest.subarray(contentStart + contentLength);

    try {
      messages.push(JSON.parse(body));
    } catch {
      // Malformed JSON body: skip it, keep the stream in sync.
    }
  }

  return { messages, rest };
}

/** Encode one JSON-RPC message with an LSP `Content-Length` frame. */
export function encodeLspFrame(message: unknown): Buffer {
  const json = JSON.stringify(message);
  return Buffer.concat([
    Buffer.from(`Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n`, "ascii"),
    Buffer.from(json, "utf8"),
  ]);
}
