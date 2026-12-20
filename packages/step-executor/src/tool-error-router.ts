import type { RunId, RequestContext } from "@vinhnt-sdk/schema";
import { sanitizeEnv } from "@vinhnt-sdk/guard";
import { formatToolFailure } from "@vinhnt-sdk/schema";
import type { ChatMessage } from "@vinhnt-sdk/schema";
import type { ToolContext, ToolDefinition } from "@vinhnt-sdk/tools";
import type { StepExecutorPluginHooks } from "./hooks.js";
import type { PermissionGate } from "./permission-gate.js";
import type { RecentCall } from "./kernel-utils.js";
import { hashArgs, raceWithAbort, toolDomain, toolSource } from "./kernel-utils.js";
import { hasErrorCode } from "@vinhnt-sdk/schema";
import type { ToolExecutionPlan } from "./step-executor.js";
import type { ModelProvider } from "@vinhnt-sdk/schema";
import { checkExternalPaths } from "./path-policy.js";

/** Dependencies required by {@link handleToolError}. */
export interface ToolErrorRouterDeps {
  readonly store: { emitEvent(event: Omit<import("@vinhnt-sdk/schema").KnownRunEvent, "sequence">, persist?: boolean): Promise<void> };
  readonly addSessionMessage: (sessionId: string | undefined, role: string, content: string, extra?: Record<string, unknown>) => Promise<void>;
  readonly pluginManager: StepExecutorPluginHooks | undefined;
  readonly permissionGate: PermissionGate;
  readonly selfCorrectOnFailure: boolean;
  readonly externalDirectoryAccess?: boolean;
  readonly workspaceRoot?: string;
  /** Epoch ms when the failing tool execution started — set when execution began (durationMs for tool.failed). */
  readonly execStartedAt?: number;
  readonly findTool: (name: string, runId?: RunId) => ToolDefinition | undefined;
  currentAgent: import("@vinhnt-sdk/schema").AgentConfig | undefined;
  runSelfCorrection: (
    tc: ToolExecutionPlan, messages: ChatMessage[], recentCalls: RecentCall[],
    step: number, runId: RunId, ctx: RequestContext,
    runAbort: AbortController, toolCtx: ToolContext, errorMsg: string,
    runModel: ModelProvider,
  ) => Promise<boolean>;
}

export async function handleToolError(
  err: unknown,
  tc: ToolExecutionPlan,
  tool: ToolDefinition,
  messages: ChatMessage[],
  step: number,
  runId: RunId,
  ctx: RequestContext,
  runAbort: AbortController,
  toolCtx: ToolContext,
  sessionId: string | undefined,
  recentCalls: RecentCall[],
  runModel: ModelProvider,
  deps: ToolErrorRouterDeps,
): Promise<boolean> {
  // Structural code check — the error may originate from a different copy of
  // @vinhnt-sdk/schema (duplicate installs), where `instanceof` always fails.
  const isPermissionDenied = hasErrorCode(err, "TOOL_PERMISSION_DENIED");
  if (hasErrorCode(err, "RUN_ABORTED")) return false;

  const errorMsg = err instanceof Error ? err.message : String(err);

  if (tc.toolName === "edit_file" && errorMsg.includes("not found") && !isPermissionDenied) {
    if (await tryReadFileFallback(tc, runAbort, runId, ctx, sessionId, messages, errorMsg, runModel, deps)) {
      recentCalls.push({ id: tc.toolName, args: tc.args, argsKey: hashArgs(tc.args) });
      return true;
    }
  }

  await deps.store.emitEvent({
    id: crypto.randomUUID(), runId, type: "tool.failed",
    occurredAt: new Date().toISOString(), traceId: ctx.traceId,
    data: {
      toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), error: errorMsg,
      ...(toolSource(tool) !== undefined ? { source: toolSource(tool)! } : {}),
      risk: tool.risk,
      ...(deps.execStartedAt !== undefined ? { durationMs: Date.now() - deps.execStartedAt } : {}),
    },
  });

  await deps.pluginManager?.fireHook("onToolFailed", {
    toolId: tc.toolId, toolName: tc.toolName, error: errorMsg,
  });

  // P1-4 RespondToModel: stable envelope so the model can self-correct.
  const failKind = isPermissionDenied ? "permission_denied" : undefined;
  const modelVisible = formatToolFailure(errorMsg, undefined, failKind);
  messages.push({ role: "tool", toolCallId: tc.toolId, content: modelVisible });
  await deps.addSessionMessage(sessionId, "tool", modelVisible, {
    toolCallId: tc.toolId, model: runModel.model,
  });

  if (!isPermissionDenied && deps.selfCorrectOnFailure) {
    return await deps.runSelfCorrection(tc, messages, recentCalls, step, runId, ctx, runAbort, toolCtx, errorMsg, runModel);
  }
  return false;
}

export async function tryReadFileFallback(
  tc: ToolExecutionPlan,
  runAbort: AbortController,
  runId: RunId,
  ctx: RequestContext,
  sessionId: string | undefined,
  messages: ChatMessage[],
  errorMsg: string,
  runModel: ModelProvider,
  deps: ToolErrorRouterDeps,
): Promise<boolean> {
  try {
    const fallbackTool = deps.findTool("read_file", runId);
    if (!fallbackTool) return false;

    const fbInput = { filePath: (tc.args as Record<string, unknown>)?.filePath ?? "" };

    if (deps.externalDirectoryAccess !== true && deps.workspaceRoot) {
      const extPath = checkExternalPaths("read_file", fbInput, deps.workspaceRoot);
      if (extPath) return false;
    }
    const fbPermResult = deps.permissionGate.checkTool(
      "read_file", fallbackTool.risk, undefined, deps.currentAgent,
    );
    if (!fbPermResult.allowed && !fbPermResult.needsApproval) return false;
    if (fbPermResult.needsApproval) {
      const reply = await deps.permissionGate.askForTool(
        "read_file", tc.toolId, runId, sessionId ?? "",
        `Fallback read_file for edit_file after error: ${errorMsg.substring(0, 100)}`,
        deps.currentAgent?.id ?? "", ctx.traceId, undefined, undefined, runAbort.signal,
        { risk: fallbackTool.risk, source: fbPermResult.source },
      );
      if (reply === "reject") return false;
    }

    const toolCtx: ToolContext = {
      sessionId: sessionId ?? "", runId,
      agentId: deps.currentAgent?.id ?? "",
      agentName: deps.currentAgent?.profile.name ?? "",
      signal: runAbort.signal, env: sanitizeEnv(),
      ask: async (input) => {
        return deps.permissionGate.askForTool(
          "read_file", tc.toolId, runId, sessionId ?? "",
          input.reason, deps.currentAgent?.id ?? "",
          ctx.traceId, deps.pluginManager, undefined, runAbort.signal,
          { risk: fallbackTool.risk, ...(input.onReply ? { onReply: input.onReply } : {}) },
        );
      },
      // Fallback read_file never asks the user — stub the question seam.
      askQuestion: async () => ({ action: "cancel" as const }),
      metadata: () => {},
      setCompensation: () => {},
    };
    const fbStart = Date.now();
    const fbOutput = await raceWithAbort(fallbackTool.execute(fbInput, toolCtx), runAbort.signal, runId);
    const fbContent = typeof fbOutput === "string" ? fbOutput : JSON.stringify(fbOutput);

    await deps.store.emitEvent({
      id: crypto.randomUUID(), runId, type: "tool.completed",
      occurredAt: new Date().toISOString(), traceId: ctx.traceId,
      data: {
        toolId: tc.toolId, toolName: "read_file", domain: toolDomain("read_file"), output: fbOutput,
        ...(toolSource(fallbackTool) !== undefined ? { source: toolSource(fallbackTool)! } : {}),
        risk: fallbackTool.risk,
        durationMs: Date.now() - fbStart,
      },
    });

    messages.push({
      role: "tool", toolCallId: tc.toolId,
      content: `${formatToolFailure(errorMsg, undefined, "file_not_found")}\n\nCurrent file content:\n${fbContent}`,
    });
    await deps.addSessionMessage(sessionId, "tool", `${formatToolFailure(errorMsg, undefined, "file_not_found")}\n\nCurrent file content:\n${fbContent}`, {
      toolCallId: tc.toolId, model: runModel.model,
    });

    await deps.pluginManager?.fireHook("onToolFailed", {
      toolId: tc.toolId, toolName: tc.toolName, error: errorMsg,
    });
    return true;
  } catch {
    return false;
  }
}
