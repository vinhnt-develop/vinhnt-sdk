/**
 * Shell command parsing utility.
 * Extracts file and args from a command string, handling quotes and escapes.
 */

export function parseCommand(cmd: string): { file: string; args: string[] } {
  const trimmed = cmd.trim();
  if (!trimmed) return { file: "", args: [] };

  const tokens: string[] = [];
  let i = 0;
  let current = "";
  let inSingle = false;
  let inDouble = false;

  while (i < trimmed.length) {
    const ch = trimmed[i] ?? "";
    if (inSingle) {
      if (ch === "'") { inSingle = false; }
      else { current += ch; }
      i++;
    } else if (inDouble) {
      if (ch === '"') { inDouble = false; i++; }
      else if (ch === "\\" && i + 1 < trimmed.length) { current += trimmed[i + 1]; i += 2; }
      else { current += ch; i++; }
    } else if (ch === "'") { inSingle = true; i++; }
    else if (ch === '"') { inDouble = true; i++; }
    else if (ch === "\\" && i + 1 < trimmed.length) { current += trimmed[i + 1]; i += 2; }
    else if (/\s/.test(ch)) {
      if (current) { tokens.push(current); current = ""; }
      i++;
    }
    else { current += ch; i++; }
  }
  if (current) tokens.push(current);

  if (tokens.length === 0) return { file: "", args: [] };
  return { file: tokens[0]!, args: tokens.slice(1) };
}

/** Windows commands handled by cmd.exe itself (no executable on disk). */
const WINDOWS_SHELL_BUILTINS = new Set([
  "echo", "dir", "type", "copy", "move", "del", "set", "cd", "chdir",
  "cls", "ver", "vol", "md", "mkdir", "rd", "rmdir", "ren", "rename",
  "pause", "title", "color",
]);

function baseName(file: string): string {
  return (file.split("/").pop()?.split("\\").pop() ?? file)
    .toLowerCase()
    .replace(/\.exe$/, "");
}

/**
 * Resolve what to actually execute. On Windows, shell builtins (`echo`, `dir`,
 * …) are not files, so `execFile("echo", …)` fails with ENOENT. Route ONLY a
 * simple builtin command (no shell operators) through `cmd.exe /c`; anything
 * containing `& | ; < > ^ ( )` keeps the original target so the shell cannot
 * be used to smuggle a second command past a base-name allowlist.
 */
export function resolveShellTarget(
  parsed: { file: string; args: string[] },
  command: string,
  platform: NodeJS.Platform = process.platform,
): { file: string; args: string[] } {
  if (platform !== "win32") return parsed;
  if (!WINDOWS_SHELL_BUILTINS.has(baseName(parsed.file))) return parsed;
  if (/[&|;<>^()]/.test(command)) return parsed;
  return {
    file: process.env.ComSpec ?? "cmd.exe",
    args: ["/d", "/s", "/c", command],
  };
}