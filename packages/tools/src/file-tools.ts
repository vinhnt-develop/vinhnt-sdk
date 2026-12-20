import { readFile, writeFile, readdir, stat, mkdir, realpath, rename, rm } from "node:fs/promises";
import { join, relative, resolve, sep, dirname, basename, isAbsolute } from "node:path";
import type { ToolContext } from "./index.js";
import type { FileReadTracker } from "./read-tracker.js";
import { generateDiff, defineTool } from "./index.js";
import { z } from "zod";
import { sanitizeForLLM } from "@vinhnt-sdk/guard";
import { ValidationError, ToolPermissionDenied } from "@vinhnt-sdk/schema";
import { parseApplyPatch, detectApplyPatchFormat, applyHunkToContent } from "./apply-patch-grammar.js";
import type { ApplyPatchOp, ApplyPatchProgram } from "./apply-patch-grammar.js";

const filePathField = z.string().min(1);

const ReadFileSchema = z.object({
  filePath: filePathField,
  stripTrailingNewline: z.boolean().optional().default(false),
});
const WriteFileSchema = z.object({
  filePath: filePathField,
  content: z.string(),
});
const EditBlockSchema = z.object({
  oldString: z.string().min(1, "oldString is required"),
  newString: z.string(),
});
const EditFileSchema = z.object({
  filePath: filePathField,
  oldString: z.string().min(1).optional(),
  newString: z.string().optional(),
  edits: z.array(EditBlockSchema).min(1).optional(),
}).refine(
  (data) => (data.oldString !== undefined && data.newString !== undefined) || (data.edits !== undefined),
  { message: "Either oldString+newString or edits array is required" },
);
const ApplyPatchSchema = z.object({
  filePath: filePathField.optional(),
  patch: z.string().min(1),
});
const ListDirectorySchema = z.object({
  dirPath: z.string().min(1),
});

const READ_FILE_SCHEMA = {
  type: "object" as const,
  properties: {
    filePath: { type: "string" as const, description: "Path relative to workspace root (or use 'path' alias)" },
    path: { type: "string" as const, description: "Alias for filePath" },
    stripTrailingNewline: { type: "boolean" as const, description: "If true, strip trailing newline", default: false },
  },
};

const WRITE_FILE_SCHEMA = {
  type: "object" as const,
  properties: {
    filePath: { type: "string" as const, description: "Path relative to workspace root (or use 'path' alias)" },
    path: { type: "string" as const, description: "Alias for filePath" },
    content: { type: "string" as const, description: "File content to write" },
  },
};

const EDIT_FILE_SCHEMA = {
  type: "object" as const,
  properties: {
    filePath: { type: "string" as const, description: "Path relative to workspace root (or use 'path' alias)" },
    path: { type: "string" as const, description: "Alias for filePath" },
    oldString: { type: "string" as const, description: "Text to search for (supports fuzzy matching). Required unless edits is provided." },
    newString: { type: "string" as const, description: "Replacement text. Required unless edits is provided." },
    edits: { type: "array" as const, items: { type: "object" as const, properties: { oldString: { type: "string" as const }, newString: { type: "string" as const } }, required: ["oldString", "newString"] }, description: "Array of search-replace blocks for multi-hunk edits" },
  },
};

const APPLY_PATCH_SCHEMA = {
  type: "object" as const,
  properties: {
    filePath: { type: "string" as const, description: "Target file for SEARCH/REPLACE patches (path relative to workspace root or 'path' alias). Ignored for structured *** Begin Patch patches - their paths come from the patch." },
    path: { type: "string" as const, description: "Alias for filePath" },
    patch: { type: "string" as const, description: "SEARCH/REPLACE blocks (<<<<<<< SEARCH ... ======= ... >>>>>>>) or a structured *** Begin Patch patch (*** Update/Add/Delete File sections with @@ hunks)" },
  },
  required: ["patch"],
};

const LIST_DIRECTORY_SCHEMA = {
  type: "object" as const,
  properties: {
    dirPath: { type: "string" as const, description: "Directory path relative to workspace root (or use 'path' alias)" },
    path: { type: "string" as const, description: "Alias for dirPath" },
  },
};

export { resolveRoot, resolveToolRoot, type RootGetter } from "./root-resolver.js";
import type { RootGetter } from "./root-resolver.js";
import { resolveToolRoot } from "./root-resolver.js";

const DEFAULT_MAX_FILE_SIZE = 1_048_576;

/**
 * Write `content` to `filePath` atomically: write to a temp file in the same
 * directory, then rename over the target. A crash mid-write never leaves a
 * truncated/partial destination file.
 */
async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const tmp = join(dirname(filePath), `.${basename(filePath)}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`);
  await writeFile(tmp, content, "utf-8");
  try {
    await rename(tmp, filePath);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

function isWithinWorkspace(target: string, workspace: string): boolean {
  const rel = relative(workspace, resolve(target));
  if (rel === "") return true;
  // On Windows, `relative()` returns an absolute path when the two paths are on
  // different drives (e.g. "C:\\Windows" from workspace "D:\\ws"). Such a value
  // has no ".." prefix and would otherwise be treated as inside the workspace.
  if (isAbsolute(rel)) return false;
  return !rel.startsWith("..") && !rel.split(sep).includes("..");
}

export { isWithinWorkspace };

/**
 * Resolve `target` to its real path using the deepest existing ancestor.
 * If the file does not exist yet (e.g. a write to a new file), the deepest
 * existing ancestor is realpath'd and the remaining segments are re-appended
 * lexically. This prevents symlink/junction escapes: a symlink inside the
 * workspace pointing outside resolves to a path that is no longer contained.
 */
async function resolveRealPath(target: string): Promise<string> {
  let current = target;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = await realpath(current);
      return tail.length === 0 ? real : join(real, ...tail);
    } catch (err) {
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT") {
        const parent = dirname(current);
        if (parent === current) {
          throw new ToolPermissionDenied(current, "Path has no existing ancestor within the workspace");
        }
        tail.unshift(basename(current));
        current = parent;
        continue;
      }
      throw err;
    }
  }
}

/**
 * Verify `target` stays inside the (realpath'd) workspace and return the real
 * path to use for I/O. Symlink/junction escapes are always rejected — even
 * when `externalDirAccess` is enabled — because the caller asked for a path
 * inside the workspace; escaping it silently would bypass containment.
 */
async function ensurePathAccess(target: string, root: string, pathLabel: string, ctx: ToolContext, externalDirAccess?: boolean): Promise<string> {
  const realRoot = await resolveRealPath(root);
  const realTarget = await resolveRealPath(target);
  if (isWithinWorkspace(realTarget, realRoot)) return realTarget;
  if (isWithinWorkspace(target, root)) {
    throw new ToolPermissionDenied(pathLabel, "Path resolves outside workspace via symlink — access rejected");
  }
  if (externalDirAccess) return realTarget;
  const reply = await ctx.ask({
    permission: "external_directory_access",
    resource: target,
    reason: `Access path outside workspace: ${pathLabel}`,
  });
  if (reply === "reject") {
    throw new ToolPermissionDenied(pathLabel, "Path outside workspace — access rejected");
  }
  return realTarget;
}

export { ensurePathAccess };

function normalizeInput(input: unknown): Record<string, unknown> {
  const v = input as Record<string, unknown> | null | undefined;
  if (!v || typeof v !== "object") return {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    result[key] = value;
  }
  if (!v.filePath && v.path && typeof v.path === "string") {
    result.filePath = v.path;
  }
  if (!v.dirPath && v.path && typeof v.path === "string") {
    result.dirPath = v.path;
  }
  if (!v.oldString && v.old_content && typeof v.old_content === "string") {
    result.oldString = v.old_content;
  }
  if (!v.newString && v.new_content && typeof v.new_content === "string") {
    result.newString = v.new_content;
  }
  return result;
}

/**
 * Create the `read_file` tool. Reads a file relative to the workspace root,
 * enforcing workspace boundaries and optionally tracking reads for the
 * kernel's file-history features.
 */
export function createReadFileTool(workspaceRoot: RootGetter, tracker?: FileReadTracker, externalDirAccess?: boolean, maxFileSize?: number) {
  return defineTool<{ filePath: string; stripTrailingNewline?: boolean }, string>({
    name: "read_file",
    label: "Read File",
    description: "Read the contents of a file from the workspace.",
    risk: "read",
    input: ReadFileSchema,
    jsonSchema: READ_FILE_SCHEMA,
    normalize: normalizeInput,
    async execute(v, ctx) {
      const root = resolveToolRoot(workspaceRoot, ctx);
      const target = await ensurePathAccess(resolve(root, v.filePath), root, v.filePath, ctx, externalDirAccess);
      const st = await stat(target);
      const mfs = maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
      if (st.size > mfs) {
        throw new ValidationError(`File too large (${st.size} bytes). Max: ${mfs} bytes`);
      }
      await tracker?.trackRead(target, st);
      const content = await readFile(target, "utf-8");
      const result = v.stripTrailingNewline ? content.replace(/\n$/, "") : content;
      return sanitizeForLLM(result, "read_file", ctx.sanitizeLimitChars);
    },
  }).toDefinition();
}

/**
 * Create the `write_file` tool. Writes content to a file, creating parent
 * directories as needed. The result reports a compact summary instead of the
 * full diff: for a new file the diff IS the entire content the model just sent
 * in the tool-call args, so echoing it back would duplicate the whole file in
 * context on every write.
 */
export function createWriteFileTool(workspaceRoot: RootGetter, tracker?: FileReadTracker, externalDirAccess?: boolean) {
  return defineTool<{ filePath: string; content: string }, {
    written: string; bytes: number;
    diff: ReturnType<typeof generateDiff>["diff"];
    additions: number; removals: number;
  }>({
    name: "write_file",
    label: "Write File",
    description: "Write content to a file (creates parents dirs if needed). Overwrites existing content.",
    risk: "write",
    input: WriteFileSchema,
    jsonSchema: WRITE_FILE_SCHEMA,
    normalize: normalizeInput,
    async execute(v, ctx) {
      const root = resolveToolRoot(workspaceRoot, ctx);
      const target = await ensurePathAccess(resolve(root, v.filePath), root, v.filePath, ctx, externalDirAccess);
      await tracker?.assertWasRead(target);
      await mkdir(dirname(target), { recursive: true });
      const oldContent = await readFile(target, "utf-8").catch(() => "");
      ctx.setCompensation(async () => {
        if (oldContent) {
          await atomicWriteFile(target, oldContent);
        } else {
          await rm(target, { force: true });
        }
      });
      await atomicWriteFile(target, v.content);
      const diff = generateDiff(v.filePath, oldContent, v.content);
      const diffText = oldContent === "" ? "" : truncateMiddle(diff.diff, MAX_WRITE_DIFF_CHARS);
      return { written: v.filePath, bytes: v.content.length, diff: diffText, additions: diff.additions, removals: diff.removals };
    },
  }).toDefinition();
}

/** Max chars of an update diff echoed back to the model (head+tail kept). */
const MAX_WRITE_DIFF_CHARS = 1500;

/** Head+tail truncation with an omission marker — bounded context cost. */
function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = Math.ceil(maxChars * 0.7);
  const tail = maxChars - head;
  return `${text.slice(0, head)}\n[... ${text.length - maxChars} chars of diff omitted ...]\n${text.slice(text.length - tail)}`;
}

function charSimilarity(a: string, b: string): number {
  const longer = a.length >= b.length ? a : b;
  const shorter = a.length < b.length ? a : b;
  if (longer.length === 0) return 1;
  let matches = 0;
  for (let i = 0; i < shorter.length; i++) {
    if (shorter.charAt(i) === longer.charAt(i)) matches++;
  }
  const diffs = longer.length - matches;
  return 1 - diffs / longer.length;
}

function findBestMatch(content: string, oldString: string): { index: number; ratio: number } | undefined {
  const lines = content.split("\n");
  const oldLines = oldString.split("\n");
  const windowLen = oldLines.length;
  if (windowLen === 0 || lines.length < windowLen) return undefined;

  let bestIdx = -1;
  let bestRatio = 0;

  for (let i = 0; i <= lines.length - windowLen; i++) {
    const window = lines.slice(i, i + windowLen).join("\n");
    const ratio = charSimilarity(window, oldString);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      bestIdx = i;
    }
  }

  if (bestRatio > 0.4) {
    const index = lines.slice(0, bestIdx).join("\n").length + (bestIdx > 0 ? 1 : 0);
    return { index, ratio: bestRatio };
  }
  return undefined;
}

/** Tokenize into words and non-word separators */
function tokenize(s: string): string[] {
  return s.split(/(\s+)/).filter(Boolean);
}

/** Token-level similarity ratio */
function tokenSimilarity(a: string, b: string): number {
  const aTok = tokenize(a);
  const bTok = tokenize(b);
  if (aTok.length === 0 && bTok.length === 0) return 1;
  let matches = 0;
  const limit = Math.min(aTok.length, bTok.length);
  for (let i = 0; i < limit; i++) {
    if (aTok[i] === bTok[i]) matches++;
  }
  const total = Math.max(aTok.length, bTok.length);
  return matches / total;
}

interface FindResult {
  start: number;
  end: number;
  ratio: number;
  layer: number;
}

function findMatchMultiLayer(content: string, oldString: string): FindResult | undefined {
  const layers: Array<{ name: string; fn: (c: string, o: string) => { start: number; end: number } | undefined }> = [
    { name: "exact", fn: (c, o) => {
      const idx = c.indexOf(o);
      return idx >= 0 ? { start: idx, end: idx + o.length } : undefined;
    }},
    { name: "trimmed", fn: (c, o) => {
      const trimmed = o.split("\n").map((l) => l.trim()).join("\n");
      const idx = c.indexOf(trimmed);
      return idx >= 0 ? { start: idx, end: idx + trimmed.length } : undefined;
    }},
    { name: "indent-agnostic", fn: (c, o) => {
      const strip = (s: string) => s.replace(/^[ \t]+/gm, "").replace(/\r\n/g, "\n");
      const tLines = strip(o).split("\n");
      const cLines = strip(c).split("\n");
      if (tLines.length < 1 || tLines.length > cLines.length) return undefined;
      for (let i = 0; i <= cLines.length - tLines.length; i++) {
        let match = true;
        for (let j = 0; j < tLines.length; j++) {
          if (cLines[i + j] !== tLines[j]) { match = false; break; }
        }
        if (match) {
          const origLines = c.split("\n");
          const beforeLen = origLines.slice(0, i).join("\n").length;
          const start = beforeLen + (i > 0 ? 1 : 0);
          const end = origLines.slice(0, i + tLines.length).join("\n").length;
          return { start, end };
        }
      }
      return undefined;
    }},
    { name: "fuzzy", fn: (c, o) => {
      const fb = findBestMatch(c, o);
      return fb ? { start: fb.index, end: fb.index + o.length } : undefined;
    }},
    { name: "case-insensitive", fn: (c, o) => {
      const lower = o.toLowerCase();
      const idx = c.toLowerCase().indexOf(lower);
      if (idx < 0) return undefined;
      // Find the actual match boundaries in original content
      const end = idx + o.length;
      // Validate we're not cutting a multi-byte char
      if (end > c.length) return undefined;
      return { start: idx, end };
    }},
    { name: "normalized-whitespace", fn: (c, o) => {
      const norm = (s: string) => s.replace(/\s+/g, " ").trim();
      const cn = norm(c);
      const on = norm(o);
      if (on.length < 5) return undefined;
      const idx = cn.indexOf(on);
      if (idx < 0) return undefined;
      // Map normalized position back to original content
      const mapToOrig = (normPos: number): number => {
        let i = 0, ni = 0;
        while (i < c.length && ni < normPos) {
          if (c[i] === " " || c[i] === "\n" || c[i] === "\t") {
            i++;
            while (i < c.length && (c[i] === " " || c[i] === "\n" || c[i] === "\t")) i++;
            ni++;
          } else {
            i++; ni++;
          }
        }
        return i;
      };
      const start = mapToOrig(idx);
      const end = mapToOrig(idx + on.length);
      if (end - start < 3) return undefined;
      return { start, end };
    }},
    { name: "token-fuzzy", fn: (c, o) => {
      const lines = c.split("\n");
      const oldLines = o.split("\n");
      const windowLen = oldLines.length;
      if (windowLen < 1 || lines.length < windowLen) return undefined;
      let bestIdx = -1;
      let bestRatio = 0;
      for (let i = 0; i <= lines.length - windowLen; i++) {
        const window = lines.slice(i, i + windowLen).join("\n");
        const ratio = tokenSimilarity(window, o);
        if (ratio > bestRatio) {
          bestRatio = ratio;
          bestIdx = i;
        }
      }
      if (bestRatio > 0.5) {
        const start = lines.slice(0, bestIdx).join("\n").length + (bestIdx > 0 ? 1 : 0);
        const end = lines.slice(0, bestIdx + windowLen).join("\n").length;
        return { start, end };
      }
      return undefined;
    }},
    { name: "context-recovery", fn: (c, o) => {
      // Try to find key phrases (longest non-whitespace parts) individually,
      // then reconstruct the span covering all found parts
      const phrases = o.split(/\s+/).filter((p) => p.length > 3 && p.length < 50);
      if (phrases.length < 2) return undefined;
      const positions: number[] = [];
      const cLower = c.toLowerCase();
      for (const phrase of phrases) {
        const idx = cLower.indexOf(phrase.toLowerCase());
        if (idx >= 0) positions.push(idx);
      }
      if (positions.length < 2) return undefined;
      const startPos = Math.min(...positions);
      const endPos = Math.max(...positions) + o.length;
      // Verify the span is reasonable
      if (endPos - startPos > o.length * 2.5) return undefined;
      return { start: startPos, end: Math.min(endPos, c.length) };
    }},
  ];

  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]!;
    const result = layer.fn(content, oldString);
    if (result) {
      // For layers 5+, verify the match is reasonable
      if (i >= 4) {
        const matched = content.slice(result.start, result.end);
        // Use normalized comparison for whitespace-agnostic layers
        const norm = (s: string) => s.replace(/\s+/g, " ").trim();
        const mNorm = layer.name === "normalized-whitespace" ? norm(matched) : matched;
        const oNorm = layer.name === "normalized-whitespace" ? norm(oldString) : oldString;
        const ratio = charSimilarity(mNorm, oNorm);
        if (ratio < 0.3) continue;
        return { ...result, ratio, layer: i + 1 };
      }
      return { ...result, ratio: 1, layer: i + 1 };
    }
  }
  return undefined;
}

function applySingleEdit(
  filePath: string, content: string, oldString: string, newString: string,
): { newContent: string; diff: ReturnType<typeof generateDiff> } {
  const result = findMatchMultiLayer(content, oldString);
  if (!result) {
    const snippet = content.length > 400 ? content.slice(0, 200) + "\n...\n" + content.slice(-200) : content;
    let msg = `oldString not found in ${filePath}. Content (${content.length} chars):\n---\n${snippet}\n---\n`;
    const fuzzyTry = findBestMatch(content, oldString);
    if (fuzzyTry) {
      const matchSnippet = content.slice(fuzzyTry.index, fuzzyTry.index + Math.min(200, oldString.length));
      msg += `Closest match (${Math.round(fuzzyTry.ratio * 100)}% character similarity) at position ${fuzzyTry.index}:\n---\n${matchSnippet}\n---\n`;
    }
    throw new ValidationError(msg);
  }

  if (result.layer === 1) {
    const first = content.indexOf(oldString);
    const last = content.lastIndexOf(oldString);
    if (first !== last) {
      const count = content.split(oldString).length - 1;
      throw new ValidationError(`oldString found ${count} times in ${filePath} — replace must match exactly once`);
    }
  }

  const newContent = content.slice(0, result.start) + newString + content.slice(result.end);
  return { newContent, diff: generateDiff(filePath, content, newContent) };
}

function applyMultiEdit(
  filePath: string, content: string, edits: readonly { oldString: string; newString: string }[],
): { newContent: string; diffs: ReturnType<typeof generateDiff>[] } {
  let current = content;
  const diffs: ReturnType<typeof generateDiff>[] = [];
  for (const edit of edits) {
    const result = applySingleEdit(filePath, current, edit.oldString, edit.newString);
    current = result.newContent;
    diffs.push(result.diff);
  }
  return { newContent: current, diffs };
}

/**
 * Create the `edit_file` tool. Applies exact/fuzzy search-and-replace edits
 * (one hunk or a multi-hunk `edits[]` array) to an existing file.
 */
export function createEditFileTool(workspaceRoot: RootGetter, tracker?: FileReadTracker, externalDirAccess?: boolean) {
  return defineTool<{ filePath: string; oldString?: string | undefined; newString?: string | undefined; edits?: readonly { oldString: string; newString: string }[] | undefined }, {
    edited: string; diff: string;
    hunkCount?: number | undefined; additions: number; removals: number;
  }>({
    name: "edit_file",
    label: "Edit File",
    description: "Apply search-and-replace edits to an existing file. Supports exact and fuzzy matching (9 layers). Pass edits[] for multiple edits in one call.",
    risk: "write",
    input: EditFileSchema,
    jsonSchema: EDIT_FILE_SCHEMA,
    normalize: normalizeInput,
    async execute(v, ctx) {
      const root = resolveToolRoot(workspaceRoot, ctx);
      const target = await ensurePathAccess(resolve(root, v.filePath), root, v.filePath, ctx, externalDirAccess);
      await tracker?.assertWasRead(target);
      const content = await readFile(target, "utf-8");

      if (v.edits && v.edits.length > 0) {
        const result = applyMultiEdit(v.filePath, content, v.edits);
        ctx.setCompensation(async () => {
          await atomicWriteFile(target, content);
        });
        await atomicWriteFile(target, result.newContent);
        const totalAdditions = result.diffs.reduce((s, d) => s + d.additions, 0);
        const totalRemovals = result.diffs.reduce((s, d) => s + d.removals, 0);
        const combinedDiff = result.diffs.map((d) => d.diff).join("\n");
        return {
          edited: v.filePath, diff: combinedDiff,
          hunkCount: result.diffs.length,
          additions: totalAdditions, removals: totalRemovals,
        };
      }

      const result = applySingleEdit(v.filePath, content, v.oldString!, v.newString!);
      ctx.setCompensation(async () => {
        await atomicWriteFile(target, content);
      });
      await atomicWriteFile(target, result.newContent);
      return { edited: v.filePath, diff: result.diff.diff, additions: result.diff.additions, removals: result.diff.removals };
    },
  }).toDefinition();
}

function parsePatch(patch: string): { oldString: string; newString: string }[] {
  const blocks: { oldString: string; newString: string }[] = [];
  const regex = /<<<<<<< SEARCH\n([\s\S]*?)=======\n([\s\S]*?)>>>>>>>\n?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(patch)) !== null) {
    blocks.push({ oldString: match[1]!, newString: match[2]! });
  }
  if (blocks.length === 0) {
    throw new ValidationError("No valid search/replace blocks found in patch");
  }
  return blocks;
}

/** Parse a structured patch: strict first, lenient fallback, rethrow strict. */
function parseStructuredPatch(patch: string): ApplyPatchProgram {
  try {
    return parseApplyPatch(patch, "strict");
  } catch (strictError) {
    try {
      return parseApplyPatch(patch, "lenient");
    } catch {
      throw strictError;
    }
  }
}

interface PlannedPatchEntry {
  readonly display: string;
  /** File content before the patch (null = did not exist). */
  readonly original: string | null;
  /** File content after the patch (null = file is deleted). */
  current: string | null;
}

/**
 * Apply a structured `*** Begin Patch` patch: every path is checked against
 * the workspace, all files are read/computed first, then committed together
 * under one compensation, so a failure anywhere leaves every file untouched.
 */
async function applyStructuredPatch(
  patch: string,
  root: string,
  ctx: ToolContext,
  tracker: FileReadTracker | undefined,
  externalDirAccess: boolean | undefined,
): Promise<{
  patched: string | string[]; blocks: number; diff: string;
  additions: number; removals: number; deleted?: string[];
}> {
  const program = parseStructuredPatch(patch);
  const ops: readonly ApplyPatchOp[] = program.ops;
  const planned = new Map<string, PlannedPatchEntry>();

  const load = async (real: string, display: string): Promise<PlannedPatchEntry> => {
    const existing = planned.get(real);
    if (existing) return existing;
    const content = await readFile(real, "utf-8").catch((err: NodeJS.ErrnoException) => {
      if (err && err.code === "ENOENT") return null;
      throw err;
    });
    const entry: PlannedPatchEntry = { display, original: content, current: content };
    planned.set(real, entry);
    return entry;
  };

  for (const op of ops) {
    const real = await ensurePathAccess(resolve(root, op.path), root, op.path, ctx, externalDirAccess);
    if (op.kind === "update") {
      await tracker?.assertWasRead(real);
      const entry = await load(real, op.path);
      if (entry.original === null) {
        throw new ValidationError(`apply_patch: file not found: ${op.path}`);
      }
      if (entry.current === null) {
        throw new ValidationError(`apply_patch: cannot update ${op.path} -- it is deleted earlier in this patch`);
      }
      let content = entry.current;
      for (const hunk of op.hunks) {
        content = applyHunkToContent(content, hunk, op.path);
      }
      if (op.moveTo !== undefined && op.moveTo !== op.path) {
        const destReal = await ensurePathAccess(resolve(root, op.moveTo), root, op.moveTo, ctx, externalDirAccess);
        if (planned.has(destReal)) {
          throw new ValidationError(`apply_patch: ${op.moveTo} has multiple operations in one patch`);
        }
        const destExists = await stat(destReal).then(() => true, () => false);
        if (destExists) {
          throw new ValidationError(`apply_patch: move target already exists: ${op.moveTo}`);
        }
        planned.set(destReal, { display: op.moveTo, original: null, current: content });
        entry.current = null;
      } else {
        entry.current = content;
      }
    } else if (op.kind === "add") {
      if (planned.has(real)) {
        throw new ValidationError(`apply_patch: ${op.path} has multiple operations in one patch`);
      }
      const exists = await stat(real).then(() => true, () => false);
      if (exists) {
        throw new ValidationError(`apply_patch: cannot add ${op.path} -- file already exists`);
      }
      planned.set(real, { display: op.path, original: null, current: op.content });
    } else {
      await tracker?.assertWasRead(real);
      const entry = await load(real, op.path);
      if (entry.original === null) {
        throw new ValidationError(`apply_patch: cannot delete ${op.path} -- file not found`);
      }
      if (entry.current === null) {
        throw new ValidationError(`apply_patch: cannot delete ${op.path} -- it is deleted earlier in this patch`);
      }
      entry.current = null;
    }
  }

  const committed: { real: string; display: string; original: string | null; next: string | null }[] = [];
  for (const [real, entry] of planned) {
    if (entry.current === entry.original) continue;
    committed.push({ real, display: entry.display, original: entry.original, next: entry.current });
  }

  if (committed.length > 0) {
    ctx.setCompensation(async () => {
      for (const c of [...committed].reverse()) {
        if (c.original !== null) await atomicWriteFile(c.real, c.original);
        else await rm(c.real, { force: true });
      }
    });
    for (const c of committed) {
      if (c.next === null) {
        await rm(c.real, { force: true });
      } else {
        await mkdir(dirname(c.real), { recursive: true });
        await atomicWriteFile(c.real, c.next);
      }
    }
  }

  let additions = 0;
  let removals = 0;
  const diffs: string[] = [];
  const patchedPaths: string[] = [];
  const deletedPaths: string[] = [];
  for (const c of committed) {
    const d = generateDiff(c.display, c.original ?? "", c.next ?? "");
    if (d.diff) diffs.push(d.diff);
    additions += d.additions;
    removals += d.removals;
    if (c.next === null) deletedPaths.push(c.display);
    else patchedPaths.push(c.display);
  }
  const blocks = ops.reduce(
    (n, op) => n + (op.kind === "update" ? Math.max(op.hunks.length, 1) : 1),
    0,
  );
  return {
    patched: patchedPaths.length === 1 ? patchedPaths[0]! : patchedPaths,
    blocks,
    diff: diffs.join("\n"),
    additions,
    removals,
    ...(deletedPaths.length > 0 ? { deleted: deletedPaths } : {}),
  };
}

/**
 * Create the `apply_patch` tool. Two wire formats: legacy SEARCH/REPLACE
 * blocks (requires `filePath`, each search string must match exactly once)
 * and the structured `*** Begin Patch` grammar (paths come from the patch;
 * multi-file edits are transactional - any failure leaves files untouched).
 */
export function createApplyPatchTool(workspaceRoot: RootGetter, tracker?: FileReadTracker, externalDirAccess?: boolean) {
  return defineTool<{ filePath?: string | undefined; patch: string }, {
    patched: string | string[]; blocks: number; diff: string;
    additions: number; removals: number; deleted?: string[] | undefined;
  }>({
    name: "apply_patch",
    label: "Apply Patch",
    description: "Apply a patch to files: SEARCH/REPLACE blocks (<<<<<<< SEARCH ... ======= ... >>>>>>>) with filePath, or a structured *** Begin Patch patch (Update/Add/Delete File sections). Each search block must match exactly once.",
    risk: "write",
    input: ApplyPatchSchema,
    jsonSchema: APPLY_PATCH_SCHEMA,
    normalize: normalizeInput,
    async execute(v, ctx) {
      const root = resolveToolRoot(workspaceRoot, ctx);
      const filePath = v.filePath;
      if (detectApplyPatchFormat(v.patch) === "legacy") {
        if (!filePath) {
          throw new ValidationError(
            "apply_patch: filePath is required for SEARCH/REPLACE patches (or send a structured *** Begin Patch patch)",
          );
        }
        const target = await ensurePathAccess(resolve(root, filePath), root, filePath, ctx, externalDirAccess);
        await tracker?.assertWasRead(target);
        const oldContent = await readFile(target, "utf-8");
        const blocks = parsePatch(v.patch);
        let content = oldContent;
        const totalAdditions: number[] = [];
        const totalRemovals: number[] = [];

        for (const block of blocks) {
          if (!content.includes(block.oldString)) {
            const snippet = content.length > 400 ? content.slice(0, 200) + "\n...\n" + content.slice(-200) : content;
            throw new ValidationError(
              `Search string not found in ${filePath} (${content.length} chars). ` +
              `File content:\n---\n${snippet}\n---\n` +
              `Searched for:\n---\n${block.oldString.slice(0, 200)}${block.oldString.length > 200 ? "..." : ""}\n---`
            );
          }
          const firstIdx = content.indexOf(block.oldString);
          const lastIdx = content.lastIndexOf(block.oldString);
          if (firstIdx !== lastIdx) {
            const count = content.split(block.oldString).length - 1;
            throw new ValidationError(`Search string found ${count} times in ${filePath} -- each block must match exactly once`);
          }
          const newContent = content.replace(block.oldString, block.newString);
          content = newContent;
          totalAdditions.push(block.newString.length);
          totalRemovals.push(block.oldString.length);
        }

        ctx.setCompensation(async () => {
          await atomicWriteFile(target, oldContent);
        });
        await atomicWriteFile(target, content);
        const diff = generateDiff(filePath, oldContent, content);
        return {
          patched: filePath,
          blocks: blocks.length,
          diff: diff.diff,
          additions: totalAdditions.reduce((a, b) => a + b, 0),
          removals: totalRemovals.reduce((a, b) => a + b, 0),
        };
      }
      return applyStructuredPatch(v.patch, root, ctx, tracker, externalDirAccess);
    },
  }).toDefinition();
}

/**
 * Default excluded directories — convenience only.
 * Extend via: `config.excludedDirs = [...DEFAULT_EXCLUDED_DIRS, "my-dir"]`
 */
export const DEFAULT_EXCLUDED_DIRS = ["node_modules", ".git"];

/**
 * Create the `list_directory` tool. Lists a directory's entries
 * (non-recursive), skipping `excludedDirs` (defaults to node_modules/.git).
 */
export function createListDirectoryTool(workspaceRoot: RootGetter, externalDirAccess?: boolean, excludedDirs?: string[]) {
  const dirsToExclude = excludedDirs ?? DEFAULT_EXCLUDED_DIRS;

  return defineTool<{ dirPath: string }, { name: string; type: string; path: string }[]>({
    name: "list_directory",
    label: "List Directory",
    description: `List files and directories in a path (non-recursive). Skips ${dirsToExclude.join(", ")}.`,
    risk: "read",
    input: ListDirectorySchema,
    jsonSchema: LIST_DIRECTORY_SCHEMA,
    normalize: normalizeInput,
    async execute(v, ctx) {
      const root = resolveToolRoot(workspaceRoot, ctx);
      const target = await ensurePathAccess(resolve(root, v.dirPath), root, v.dirPath, ctx, externalDirAccess);
      const entries = await readdir(target, { withFileTypes: true });
      return entries
        .filter((e) => !dirsToExclude.includes(e.name))
        .map((e) => ({
          name: e.name,
          type: e.isDirectory() ? "directory" : "file",
          path: join(v.dirPath, e.name),
        }));
    },
  }).toDefinition();
}
