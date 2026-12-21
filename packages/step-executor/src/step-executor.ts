import type { RunId, AgentConfig, RequestContext } from "@vinhnt-sdk/schema";
import { formatToolFailure, hasErrorCode, getLogger } from "@vinhnt-sdk/schema";
import type { ChatMessage } from "@vinhnt-sdk/schema";
import type { ToolContext, ToolDefinition, QuestionStore, ElicitationStore, PlanApprovalStore } from "@vinhnt-sdk/tools";

import type { StepExecutorPluginHooks } from "./hooks.js";
import type { PermissionGate, PermissionCheckResult } from "./permission-gate.js";
import type { RecentCall } from "./kernel-utils.js";
import { detectDoomLoop, hashArgs, DOOM_LOOP_THRESHOLD, raceWithAbort, toolDomain, toolSource, withToolTimeout } from "./kernel-utils.js";
import { resolveLoopPolicy, type LoopDetectionConfig } from "./loop-policy.js";
import type { ToolCallOutcome } from "./termination.js";
import { inferStepType } from "@vinhnt-sdk/schema";
import type { KnownRunEvent } from "@vinhnt-sdk/schema";
import type { ModelCaller } from "@vinhnt-sdk/llm";
import type { ModelProvider } from "@vinhnt-sdk/schema";
import type { ToolSaga } from "@vinhnt-sdk/tools";
import { buildToolContext, type MetadataRef } from "./tool-context-builder.js";
import { handleApproval as handleApprovalFn } from "./approval-handler.js";
import { handleToolError as handleToolErrorFn } from "./tool-error-router.js";
import { runSelfCorrection as runSelfCorrectionFn } from "./self-correction.js";
import { redactObjectSecrets, redactSecrets, evaluateGuards, type ToolGuard } from "@vinhnt-sdk/guard";
import { processToolResults } from "./tool-result-processor.js";
import { checkExternalPaths, PATH_AWARE_TOOLS } from "./path-policy.js";
import type { FileSnapshotRecorder, FileSnapshotRef } from "./file-snapshot.js";

/**
 * Handoff signal — returned by a tool to transfer control to another agent.
 * Detected by the step-executor and forwarded to the run-loop.
 */
export interface HandoffSignal {
  readonly type: "handoff";
  readonly targetAgentId: AgentId;
  readonly reason: string;
  readonly summary?: string | undefined;
  readonly context?: Record<string, unknown> | undefined;
}

import type { AgentId } from "@vinhnt-sdk/schema";

async function safeEmit(store: StepExecutorDeps["store"], event: Omit<KnownRunEvent, "sequence">): Promise<void> {
  try { await store.emitEvent(event); } catch (err) { getLogger().warn("[safeEmit] Failed to emit event:", err); }
}

/** Dependencies required by {@link StepExecutor}. */
export interface StepExecutorDeps {
  readonly store: { emitEvent(event: Omit<KnownRunEvent, "sequence">, persist?: boolean): Promise<void> };
  readonly addSessionMessage: (sessionId: string | undefined, role: string, content: string, extra?: Record<string, unknown>) => Promise<void>;
  readonly pluginManager: StepExecutorPluginHooks | undefined;
  readonly permissionGate: PermissionGate;
  readonly modelCaller: ModelCaller;
  readonly maxToolCallsPerStep: number;
  readonly maxConcurrentToolCalls?: number;
  readonly maxSelfCorrectAttempts: number;
  readonly selfCorrectOnFailure: boolean;
  currentAgent: AgentConfig | undefined;
  saga: ToolSaga;
  /** Resolve the active agent for a run — used to keep parallel runs isolated. */
  readonly agentForRun?: (runId: RunId) => AgentConfig | undefined;
  /** Resolve the active saga for a run — used to keep parallel runs isolated. */
  readonly sagaForRun?: (runId: RunId) => ToolSaga;
  readonly doomLoopThreshold: number;
  /** P1-3: config-driven doom-loop policy (default action `"ask"`). */
  readonly loopDetection?: LoopDetectionConfig;
  readonly externalDirectoryAccess?: boolean;
  readonly workspaceRoot?: string;
  /**
   * P3.3: sandbox mode from kernel config (`sandbox.mode`) — surfaced to
   * tools through `ToolContext.sandboxScope` (shell tool honors it over
   * its own `sandboxScope` config).
   */
  readonly sandboxMode?: string;
  readonly findTool: (name: string, runId?: RunId) => ToolDefinition | undefined;
  readonly hasTool: (name: string) => boolean;
  /** P1-7: scrub secrets from tool outputs before persist/send (default true). */
  readonly redactToolOutputs?: boolean;
  /** Max chars of a single tool output the model sees (head+tail kept; default 100_000). */
  readonly maxToolOutputChars?: number;
  /** P7.1: sanitizer truncation cap from `ContextBudget.sanitizeLimitChars`. */
  readonly sanitizeLimitChars?: number;
  /**
   * Store backing the `question` tool's durable request/reply path. When set,
   * `ctx.askQuestion` emits `question.requested`/`question.replied` and awaits
   * the user's reply (HITL ask).
   */
  readonly questionStore?: QuestionStore;
  /** Default timeout (ms) for a question wait. */
  readonly questionTimeoutMs?: number;
  /**
   * Store backing the `elicit` tool's durable request/reply path. When set,
   * `ctx.askElicitation` emits `elicitation.requested`/`elicitation.replied`
   * and awaits the user's structured reply (HITL elicitation).
   */
  readonly elicitStore?: ElicitationStore;
  /** Default timeout (ms) for an elicitation wait. */
  readonly elicitTimeoutMs?: number;
  /**
   * Store backing the `submit_plan` tool's durable request/reply path. When set,
   * `ctx.askPlan` emits `plan.requested`/`plan.replied` and awaits the user's
   * decision (HITL plan approval).
   */
  readonly planStore?: PlanApprovalStore;
  /** Default timeout (ms) for a plan review wait. */
  readonly planTimeoutMs?: number;
  /**
   * P3.1: monotonic tool guards evaluated before every tool execution.
   * `deny` fails the call outright; `escalate` forces a user approval ask
   * (bypasses auto-approval) — see {@link evaluateGuards}.
   */
  readonly guards?: readonly ToolGuard[];
  /**
   * G7.2: per-step file snapshot recorder (P2-3). When set, mutating file
   * tools are pre-imaged right before execution and refs ride the
   * `tool.completed` event as `metadata.fileSnapshots`. Omit = off.
   */
  readonly fileSnapshots?: FileSnapshotRecorder;
}

/** One planned tool invocation within a step. */
export interface ToolExecutionPlan {
  toolId: string;
  toolName: string;
  args: unknown;
}

/**
 * Executes tool calls within a run step — manages permissions, approval,
 * plugin hooks, doom-loop detection, external-path checking, concurrent
 * execution, self-correction, saga recording, and fallback strategies.
 */
export class StepExecutor {
  private readonly deps: StepExecutorDeps;

  constructor(deps: StepExecutorDeps) {
    this.deps = deps;
  }

  /** Swap the saga reference for per-run saga scoping */
  setSaga(saga: ToolSaga): void {
    this.deps.saga = saga;
  }

  /** Swap the current agent reference for per-run agent scoping */
  setCurrentAgent(agent: AgentConfig | undefined): void {
    this.deps.currentAgent = agent;
  }

  /** Get the current agent reference (used by kernel to save prev before swap) */
  getCurrentAgent(): AgentConfig | undefined {
    return this.deps.currentAgent;
  }

  /** Resolve the agent that owns the given run, falling back to the instance default. */
  private agentFor(runId: RunId): AgentConfig | undefined {
    return this.deps.agentForRun ? this.deps.agentForRun(runId) : this.deps.currentAgent;
  }

  /** Resolve the saga that owns the given run, falling back to the instance default. */
  private sagaFor(runId: RunId): ToolSaga {
    return this.deps.sagaForRun ? this.deps.sagaForRun(runId) : this.deps.saga;
  }

  private async runConcurrent<T>(tasks: (() => Promise<T>)[], concurrency: number): Promise<PromiseSettledResult<T>[]> {
    const results: PromiseSettledResult<T>[] = new Array(tasks.length);
    const running: Promise<void>[] = [];
    let idx = 0;

    const exec = async (i: number): Promise<void> => {
      const task = tasks[i];
      if (!task) return;
      try {
        results[i] = { status: "fulfilled", value: await task() };
      } catch (e) {
        results[i] = { status: "rejected", reason: e };
      }
    };

    const next = (): Promise<void> => {
      if (idx >= tasks.length) return Promise.resolve();
      const i = idx++;
      const p = exec(i).then(next);
      running.push(p);
      if (running.length >= concurrency) {
        return Promise.race(running).then(() => Promise.resolve());
      }
      return next();
    };

    await next();
    await Promise.allSettled(running);
    return results;
  }

  /**
   * Execute a batch of tool calls for the current step.
   * Handles permission gating, approval dialogs, plugin hooks, doom-loop
   * detection, external-path checks, concurrent execution with configurable
   * concurrency, self-correction on failure, and saga compensation recording.
   */
  async executeToolCalls(
    toolCalls: ToolExecutionPlan[],
    messages: ChatMessage[],
    step: number,
    runId: RunId,
    ctx: RequestContext,
    runAbort: AbortController,
    sessionId: string | undefined,
    runModel: ModelProvider,
    priorRecentCalls?: readonly RecentCall[],
  ): Promise<{ toolCallCount: number; recentCalls: RecentCall[]; selfCorrectTokens: { input: number; output: number }; toolResults: ToolCallOutcome[]; handoff?: HandoffSignal }> {
    const selfCorrectTokens = { input: 0, output: 0 };
    let toolCallCount = 0;
    // Run-scoped doom-loop history (seeded across steps so identical repeats
    // in later steps are actually detected — a per-step reset made the
    // threshold structurally unreachable).
    const recentCalls: RecentCall[] = priorRecentCalls ? [...priorRecentCalls] : [];
    const toolResults: ToolCallOutcome[] = [];
    const limit = this.deps.maxToolCallsPerStep;

    for (let batchStart = 0; batchStart < toolCalls.length && !runAbort.signal.aborted && toolCallCount < limit; batchStart += limit) {
      const batch = toolCalls.slice(batchStart, Math.min(batchStart + limit, toolCalls.length));

      // Classify doom-loop candidates against config-driven policy (P1-3).
      const fallbackThreshold = this.deps.doomLoopThreshold ?? DOOM_LOOP_THRESHOLD;
      const doomCandidates: ToolExecutionPlan[] = [];
      const batchIdentical = new Map<string, number>();
      const execBatchPre: ToolExecutionPlan[] = [];
      for (const tc of batch) {
        const policy = resolveLoopPolicy(this.deps.loopDetection, tc.toolName, fallbackThreshold);
        if (!policy.enabled || policy.action === "allow") {
          execBatchPre.push(tc);
          continue;
        }
        const argsKey = hashArgs(tc.args);
        const key = `${tc.toolName}:${argsKey}`;
        const prevCount = recentCalls.filter((r) => r.id === tc.toolName && (r.argsKey ?? hashArgs(r.args)) === argsKey).length;
        const totalSoFar = prevCount + (batchIdentical.get(key) ?? 0);
        if (totalSoFar >= policy.threshold) {
          doomCandidates.push(tc);
        } else {
          batchIdentical.set(key, (batchIdentical.get(key) ?? 0) + 1);
          execBatchPre.push(tc);
        }
      }

      // Resolve doom candidates via policy: ask / stop / inject-hint / allow.
      const pendingEmits: Promise<void>[] = [];
      const preDoomResults: { tc: ToolExecutionPlan; result: "doom" | "doom-hint"; reason?: string }[] = [];
      const execBatch = [...execBatchPre];
      for (const tc of doomCandidates) {
        const policy = resolveLoopPolicy(this.deps.loopDetection, tc.toolName, fallbackThreshold);
        const doomMsg = `Doom loop: "${tc.toolName}" called ${policy.threshold}x with identical args`;
        if (policy.action === "ask" && !this.deps.permissionGate.isDoomLoopBypassed?.(tc.toolName)) {
          const reply = await this.deps.permissionGate.askForTool(
            tc.toolName, tc.toolId, runId, sessionId ?? "",
            `${doomMsg}. Allow this call to continue?`,
            this.agentFor(runId)?.id ?? "", ctx.traceId,
            this.deps.pluginManager, undefined, runAbort.signal,
            { forceAsk: true, permissionKey: "doom_loop" },
          );
          if (reply === "reject") {
            preDoomResults.push({ tc, result: "doom", reason: `${doomMsg}. Rejected by user.` });
            pendingEmits.push(safeEmit(this.deps.store, {
              id: crypto.randomUUID(), runId, type: "tool.failed",
              occurredAt: new Date().toISOString(), traceId: ctx.traceId,
              data: { toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), decision: "deny", error: `${doomMsg}. Rejected by user.` },
            }));
          } else {
            // once / always → allow this call through
            execBatch.push(tc);
          }
        } else if (policy.action === "inject-hint") {
          preDoomResults.push({ tc, result: "doom-hint", reason: doomMsg });
          pendingEmits.push(safeEmit(this.deps.store, {
            id: crypto.randomUUID(), runId, type: "tool.failed",
            occurredAt: new Date().toISOString(), traceId: ctx.traceId,
            data: { toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), error: doomMsg },
          }));
        } else {
          // action "stop", or "ask" with bypass → hard stop
          preDoomResults.push({ tc, result: "doom", reason: `${doomMsg}. Aborting to prevent infinite loop.` });
          pendingEmits.push(safeEmit(this.deps.store, {
            id: crypto.randomUUID(), runId, type: "tool.failed",
            occurredAt: new Date().toISOString(), traceId: ctx.traceId,
            data: { toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), error: `${doomMsg}` },
          }));
        }
      }

      const tasks = execBatch.map((tc) => async () => {
        const policy = resolveLoopPolicy(this.deps.loopDetection, tc.toolName, fallbackThreshold);
        if (policy.enabled && policy.action !== "allow" && detectDoomLoop(recentCalls, tc.toolName, tc.args, policy.threshold)) {
          const doomMsg = `Doom loop: "${tc.toolName}" called ${policy.threshold}x with identical args`;
          if (policy.action === "ask" && !this.deps.permissionGate.isDoomLoopBypassed?.(tc.toolName)) {
            const reply = await this.deps.permissionGate.askForTool(
              tc.toolName, tc.toolId, runId, sessionId ?? "",
              `${doomMsg}. Allow this call to continue?`,
              this.agentFor(runId)?.id ?? "", ctx.traceId,
              this.deps.pluginManager, undefined, runAbort.signal,
              { forceAsk: true, permissionKey: "doom_loop" },
            );
            if (reply === "reject") {
              await safeEmit(this.deps.store, {
                id: crypto.randomUUID(), runId, type: "tool.failed",
                occurredAt: new Date().toISOString(), traceId: ctx.traceId,
                data: { toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), decision: "deny", error: `${doomMsg}. Rejected by user.` },
              });
              return { tc, result: "doom" as const };
            }
            // once / always → fall through and execute
          } else if (policy.action === "inject-hint") {
            await safeEmit(this.deps.store, {
              id: crypto.randomUUID(), runId, type: "tool.failed",
              occurredAt: new Date().toISOString(), traceId: ctx.traceId,
              data: { toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), error: doomMsg },
            });
            return { tc, result: "doom-hint" as const };
          } else {
            await safeEmit(this.deps.store, {
              id: crypto.randomUUID(), runId, type: "tool.failed",
              occurredAt: new Date().toISOString(), traceId: ctx.traceId,
              data: { toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), error: doomMsg },
            });
            return { tc, result: "doom" as const };
          }
        }

        if (this.deps.externalDirectoryAccess !== true && this.deps.workspaceRoot) {
          const perRunRoot = ctx.overrides?.workspaceRoot ?? this.deps.workspaceRoot;
          const externalPath = checkExternalPaths(tc.toolName, tc.args, perRunRoot);
          if (externalPath) {
            await safeEmit(this.deps.store, {
              id: crypto.randomUUID(), runId, type: "tool.failed",
              occurredAt: new Date().toISOString(), traceId: ctx.traceId,
              data: { toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), error: `External directory: ${externalPath}` },
            });
            return { tc, result: "external" as const, reason: `External directory: ${externalPath}` };
          }
        }

        const tool = this.deps.findTool(tc.toolName, runId);
        if (!tool) {
          const registered = this.deps.hasTool(tc.toolName);
          await safeEmit(this.deps.store, {
            id: crypto.randomUUID(), runId, type: "tool.failed",
            occurredAt: new Date().toISOString(), traceId: ctx.traceId,
            data: {
              toolId: tc.toolId, toolName: tc.toolName,
              domain: toolDomain(tc.toolName),
              ...(registered ? { decision: "deny" as const } : {}),
              error: registered
                ? `Tool "${tc.toolName}" not found (denied by policy)`
                : `Tool "${tc.toolName}" not found`,
            },
          });
          return { tc, result: "not-found" as const };
        }

        // P3.1: monotonic tool guards — evaluate BEFORE the permission gate so
        // a guard `deny` cannot be resurrected by a saved approval, and an
        // `escalate` forces a real user ask (forceAsk bypasses auto-approval).
        if (this.deps.guards && this.deps.guards.length > 0) {
          const guardDecision = await evaluateGuards(
            [...this.deps.guards],
            {
              toolId: tc.toolId,
              ...(sessionId !== undefined ? { sessionId } : {}),
              runId,
            },
            { toolName: tc.toolName, input: tc.args, risk: tool.risk },
          );
          if (guardDecision.decision === "deny") {
            const guardReason = `Guard denied tool "${tc.toolName}": ${guardDecision.reason ?? "policy violation"}`;
            await safeEmit(this.deps.store, {
              id: crypto.randomUUID(), runId, type: "tool.failed",
              occurredAt: new Date().toISOString(), traceId: ctx.traceId,
              data: {
                toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName),
                decision: "deny", error: guardReason,
                ...(toolSource(tool) !== undefined ? { source: toolSource(tool)! } : {}), risk: tool.risk,
              },
            });
            return { tc, result: "denied" as const, reason: guardReason };
          }
          if (guardDecision.decision === "escalate") {
            const escalateReason = guardDecision.reason ?? `Guard escalated tool "${tc.toolName}" for approval`;
            const reply = await this.deps.permissionGate.askForTool(
              tc.toolName, tc.toolId, runId, sessionId ?? "",
              escalateReason, this.agentFor(runId)?.id ?? "", ctx.traceId,
              this.deps.pluginManager, undefined, runAbort.signal,
              { forceAsk: true, permissionKey: "guard_escalate" },
            );
            if (reply === "reject") {
              const guardReason = `Guard escalation rejected by user for tool "${tc.toolName}"`;
              await safeEmit(this.deps.store, {
                id: crypto.randomUUID(), runId, type: "tool.failed",
                occurredAt: new Date().toISOString(), traceId: ctx.traceId,
                data: {
                  toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName),
                  decision: "deny", error: guardReason,
                  ...(toolSource(tool) !== undefined ? { source: toolSource(tool)! } : {}), risk: tool.risk,
                },
              });
              return { tc, result: "denied" as const, reason: guardReason };
            }
          }
        }

        // P1-F: onBeforeToolExecution fired below — right before tool.execute.
        // Monotonic sub-agent permissions: a child run can never exceed its
        // parent's ceiling, even if its own ruleset is wider.
        if (ctx.parentRunId) {
          const parentAgent = this.agentFor(ctx.parentRunId as RunId);
          if (parentAgent) {
            const parentPerm = this.deps.permissionGate.checkTool(
              tc.toolName, tool.risk, tc.args as Record<string, unknown>, parentAgent,
            );
            if (!parentPerm.allowed && !parentPerm.needsApproval) {
              const reason = `Sub-agent denied: parent is not allowed to run "${tc.toolName}"`;
              await safeEmit(this.deps.store, {
                id: crypto.randomUUID(), runId, type: "tool.failed",
                occurredAt: new Date().toISOString(), traceId: ctx.traceId,
                data: { toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), decision: "deny", error: reason },
              });
              return { tc, result: "denied" as const, reason };
            }
          }
        }

        const permResult = this.deps.permissionGate.checkTool(
          tc.toolName, tool.risk, tc.args as Record<string, unknown>, this.agentFor(runId),
        );
        if (!permResult.allowed && !permResult.needsApproval) {
          await safeEmit(this.deps.store, {
            id: crypto.randomUUID(), runId, type: "tool.failed",
            occurredAt: new Date().toISOString(), traceId: ctx.traceId,
            data: {
              toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), decision: "deny", error: permResult.reason!,
              ...(toolSource(tool) !== undefined ? { source: toolSource(tool)! } : {}), risk: tool.risk,
            },
          });
          return { tc, result: "denied" as const, reason: permResult.reason! };
        }

        const compensationRef: { current: (() => Promise<void>) | null } = { current: null };
        const metadataRef: MetadataRef = { };
        const toolCtx = await this.buildToolContext(tc, runId, sessionId, ctx, runAbort, tool, compensationRef, metadataRef, (action) => {
          // Write-ahead compensation: register the moment the tool declares it,
          // not after execute() resolves (a crash in between lost the rollback).
          this.sagaFor(runId).registerCompensation(tc.toolId, {
            entry: { toolId: tc.toolId, toolName: tc.toolName, input: tc.args, output: undefined, timestamp: Date.now(), step },
            compensate: action,
          });
        });
        // Self-approval is an optimization for first-party tools only: a tool
        // loaded from the workspace (custom) or an MCP server must not be able
        // to skip the kernel gate just by declaring `selfApproving: true`.
        const source = toolSource(tool);
        const trustedSelfApproving = tool.selfApproving === true && source === "system";
        const approved = await this.handleApproval(permResult, tc, toolCtx, runId, ctx, sessionId, messages, trustedSelfApproving);
        if (!approved) return { tc, result: "rejected" as const };

        await safeEmit(this.deps.store, {
          id: crypto.randomUUID(), runId, type: "step.type_changed",
          occurredAt: new Date().toISOString(), traceId: ctx.traceId,
          data: { stepType: inferStepType(tc.toolName), stepNumber: step, toolName: tc.toolName },
        });

        await safeEmit(this.deps.store, {
          id: crypto.randomUUID(), runId, type: "tool.invoked",
          occurredAt: new Date().toISOString(), traceId: ctx.traceId,
          data: {
            toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), decision: "allow",
            // Redact BEFORE persisting: run events are stored in the trajectory
            // and must never contain raw credentials from tool arguments.
            input: redactObjectSecrets(tc.args),
            ...(toolSource(tool) !== undefined ? { source: toolSource(tool)! } : {}), risk: tool.risk,
          },
        });

        const invHookResult = await this.deps.pluginManager?.fireHook("onToolInvoked", {
          toolId: tc.toolId, toolName: tc.toolName, input: tc.args,
        });
        const effectiveInput = invHookResult?.modified?.input ?? tc.args;

        // P1-F: onBeforeToolExecution — intercept/modify input right before execution.
        const beforeExecResult = await this.deps.pluginManager?.fireHook("onBeforeToolExecution", {
          toolId: tc.toolId, toolName: tc.toolName, input: effectiveInput,
        });
        const execInput = beforeExecResult?.modified?.input ?? effectiveInput;

        // Re-validate permission if the execution hook modified the input further.
        if (execInput !== effectiveInput) {
          const rePerm = this.deps.permissionGate.checkTool(
            tc.toolName, tool.risk, execInput as Record<string, unknown>, this.agentFor(runId),
          );
          if (!rePerm.allowed && !rePerm.needsApproval) {
            await safeEmit(this.deps.store, {
              id: crypto.randomUUID(), runId, type: "tool.failed",
              occurredAt: new Date().toISOString(), traceId: ctx.traceId,
              data: {
                toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName), decision: "deny", error: `Plugin-modified input rejected: ${rePerm.reason}`,
                ...(toolSource(tool) !== undefined ? { source: toolSource(tool)! } : {}), risk: tool.risk,
              },
            });
            return { tc, result: "denied" as const, reason: rePerm.reason! };
          }
        }

        // G7.2: capture file pre-images right before execution (post-approval,
        // post-hooks — best-effort, never throws; [] when not a snapshot tool).
        const fileSnapRefs: readonly FileSnapshotRef[] = this.deps.fileSnapshots
          ? await this.deps.fileSnapshots.capture({
              toolName: tc.toolName,
              input: execInput,
              toolCallId: tc.toolId,
              step,
              runId,
            })
          : [];

        // Write-ahead saga entry: recorded BEFORE execution so rollbackStep
        // still sees a tool that fails after its side effects.
        this.sagaFor(runId).record({
          toolId: tc.toolId, toolName: tc.toolName,
          input: execInput, output: undefined,
          timestamp: Date.now(), step,
        });

        const execStartedAt = Date.now();
        const toolTimeout = tool.timeoutMs;
        // RV-19: cooperative timeout — the tool's context signal is replaced
        // with a local controller aborted at the deadline so the tool can stop
        // its side effects, while the promise still hard-caps at the deadline.
        const execPromise = toolTimeout
          ? withToolTimeout(
              (signal) => tool.execute(execInput, { ...toolCtx, signal }),
              toolTimeout,
              runAbort.signal,
              `Tool "${tc.toolName}" timed out after ${toolTimeout}ms`,
            )
          : tool.execute(execInput, toolCtx);

        try {
          const output = await raceWithAbort(execPromise, runAbort.signal, runId);

          // P1-F: onAfterToolExecution — intercept/modify the raw tool output.
          const afterExecResult = await this.deps.pluginManager?.fireHook("onAfterToolExecution", {
            toolId: tc.toolId, toolName: tc.toolName, output,
          });
          const execOutput = afterExecResult?.modified?.output ?? output;

          const compHookResult = await this.deps.pluginManager?.fireHook("onToolCompleted", {
            toolId: tc.toolId, toolName: tc.toolName, output: execOutput,
          });
          const effectiveOutput = compHookResult?.modified?.output ?? execOutput;

          this.sagaFor(runId).updateEntry(tc.toolId, {
            output: effectiveOutput,
            timestamp: Date.now(),
          });

          if (compensationRef.current) {
            this.sagaFor(runId).registerCompensation(tc.toolId, {
              entry: { toolId: tc.toolId, toolName: tc.toolName, input: effectiveInput, output: effectiveOutput, timestamp: Date.now(), step },
              compensate: compensationRef.current,
            });
          }

          // G7.2: merge snapshot refs into the event metadata (never content).
          const completedMetadata: Record<string, unknown> = {
            ...(metadataRef.current ?? {}),
            ...(fileSnapRefs.length > 0 ? { fileSnapshots: fileSnapRefs } : {}),
          };

          await safeEmit(this.deps.store, {
            id: crypto.randomUUID(), runId, type: "tool.completed",
            occurredAt: new Date().toISOString(), traceId: ctx.traceId,
            data: {
              toolId: tc.toolId, toolName: tc.toolName, domain: toolDomain(tc.toolName),
              // Same invariant as tool.invoked: scrub secrets before the event
              // is persisted, not only when replaying session messages.
              output: typeof effectiveOutput === "string"
                ? redactSecrets(effectiveOutput)
                : redactObjectSecrets(effectiveOutput),
              ...(Object.keys(completedMetadata).length > 0 ? { metadata: completedMetadata } : {}),
              ...(toolSource(tool) !== undefined ? { source: toolSource(tool)! } : {}),
              risk: tool.risk,
              durationMs: Date.now() - execStartedAt,
            },
          });

          return { tc, result: "success" as const, output: effectiveOutput };
        } catch (err) {
          if (!hasErrorCode(err, "RUN_ABORTED")) {
            // P1-N: never log raw tool args — they may contain apiKeys/secrets.
            getLogger().error("[step-executor] Tool execution error", { toolId: tc.toolId, toolName: tc.toolName, error: err instanceof Error ? err.message : String(err), input: redactObjectSecrets(tc.args) });
          }
          const corrected = await handleToolErrorFn(err, tc, tool, messages, step, runId, ctx, runAbort, toolCtx, sessionId, recentCalls, runModel, {
            store: this.deps.store,
            addSessionMessage: this.deps.addSessionMessage,
            execStartedAt,
            pluginManager: this.deps.pluginManager,
            permissionGate: this.deps.permissionGate,
            selfCorrectOnFailure: this.deps.selfCorrectOnFailure,
            ...(this.deps.externalDirectoryAccess !== undefined ? { externalDirectoryAccess: this.deps.externalDirectoryAccess } : {}),
            ...(this.deps.workspaceRoot !== undefined ? { workspaceRoot: ctx.overrides?.workspaceRoot ?? this.deps.workspaceRoot } : {}),
            findTool: this.deps.findTool,
            currentAgent: this.agentFor(runId),
            runSelfCorrection: (tc, messages, recentCalls, step, runId, ctx, runAbort, toolCtx, errorMsg, runModel) =>
              this.runSelfCorrection(tc, messages, recentCalls, step, runId, ctx, runAbort, toolCtx, errorMsg, runModel, selfCorrectTokens),
          });
          // A successfully self-corrected call already achieved the side effect;
          // rolling the step back would undo the corrected work.
          if (!corrected) {
            const report = await this.sagaFor(runId).rollbackStep(step);
            if (report.failures.length > 0) {
              getLogger().warn(`[step-executor] Rollback left ${report.failures.length} uncompensated action(s)`);
            }
          }
          return { tc, result: "failed" as const };
        }
      });

      // D4: a task can reject OUTSIDE its inner try (findTool, guards,
      // permission, approval, context build, plugin hooks, rollback). Convert
      // rejections into a fulfilled "failed" result with a proper toolCallId
      // tool message, so the assistant's toolCalls declaration is never left
      // without a matching tool message (orphan / provider pairing error).
      const guardedTasks = tasks.map((task, i) => {
        const tc = execBatch[i]!;
        return async () => {
          try {
            return await task();
          } catch (err) {
            const reasonStr = err instanceof Error ? err.message : String(err);
            if (!hasErrorCode(err, "RUN_ABORTED")) {
              getLogger().error("[step-executor] Tool task failed before execution", {
                toolId: tc.toolId, toolName: tc.toolName, error: reasonStr,
                input: redactObjectSecrets(tc.args),
              });
              const answered = messages.some((m) => m.role === "tool" && m.toolCallId === tc.toolId);
              if (!answered) {
                const content = formatToolFailure(reasonStr);
                messages.push({ role: "tool", toolCallId: tc.toolId, content });
                await this.deps.addSessionMessage(sessionId, "tool", content, {
                  toolCallId: tc.toolId, model: runModel.model ?? "",
                });
              }
            }
            return { tc, result: "failed" as const, reason: reasonStr };
          }
        };
      });

      await Promise.all(pendingEmits);

      const concurrency = this.deps.maxConcurrentToolCalls ?? 5;
      const taskResults = await this.runConcurrent(guardedTasks, concurrency);
      if (runAbort.signal.aborted) break;

      // Merge pre-classified doom outcomes with concurrent task results.
      const results: PromiseSettledResult<{ tc: ToolExecutionPlan; result: string; reason?: string; output?: unknown }>[] = [
        ...taskResults,
        ...preDoomResults.map((r) => ({ status: "fulfilled" as const, value: r })),
      ];

      // Detect handoff in tool results — if found, stop processing and signal run-loop
      const handoffResult = this.detectHandoff(results);
      if (handoffResult) {
        // Add a tool message indicating the handoff (for conversation history)
        const handoffContent = `Handoff initiated: transferring control to agent "${handoffResult.signal.targetAgentId}". Reason: ${handoffResult.signal.reason}`;
        messages.push({
          role: "tool",
          toolCallId: handoffResult.tc.toolId,
          content: handoffContent,
        });
        await this.deps.addSessionMessage(sessionId, "tool", handoffContent, {
          toolCallId: handoffResult.tc.toolId, model: runModel.model ?? "",
        });
        return {
          toolCallCount: toolCallCount + 1,
          recentCalls,
          selfCorrectTokens,
          toolResults,
          handoff: handoffResult.signal,
        };
      }

      const processed = await processToolResults(results, fallbackThreshold, messages, sessionId, { model: runModel.model }, toolCallCount, recentCalls, toolResults, {
        addSessionMessage: this.deps.addSessionMessage,
        ...(this.deps.redactToolOutputs !== undefined ? { redactToolOutputs: this.deps.redactToolOutputs } : {}),
        ...(this.deps.maxToolOutputChars !== undefined ? { maxToolOutputChars: this.deps.maxToolOutputChars } : {}),
      });
      toolCallCount = processed.toolCallCount;
      recentCalls.length = 0;
      recentCalls.push(...processed.recentCalls);
      toolResults.length = 0;
      toolResults.push(...processed.toolResults);
      if (processed.breakBatch) break;
    }

    return { toolCallCount, recentCalls, selfCorrectTokens, toolResults };
  }

  private async buildToolContext(
    tc: ToolExecutionPlan, runId: RunId, sessionId: string | undefined,
    ctx: RequestContext, runAbort: AbortController, tool: ToolDefinition,
    compensationRef: { current: (() => Promise<void>) | null },
    metadataRef: MetadataRef,
    onCompensation?: (action: () => Promise<void>) => void,
  ): Promise<ToolContext> {
    const resolvedWorkspaceRoot = ctx.overrides?.workspaceRoot ?? this.deps.workspaceRoot;
    return buildToolContext(tc, runId, sessionId, ctx, runAbort, compensationRef, metadataRef, {
      ...(onCompensation !== undefined ? { onCompensation } : {}),
      pluginManager: this.deps.pluginManager,
      permissionGate: this.deps.permissionGate,
      currentAgent: this.agentFor(runId),
      toolRisk: tool.risk,
      workspaceRoot: resolvedWorkspaceRoot,
      ...(this.deps.sandboxMode !== undefined ? { sandboxScope: this.deps.sandboxMode } : {}),
      ...(this.deps.sanitizeLimitChars !== undefined ? { sanitizeLimitChars: this.deps.sanitizeLimitChars } : {}),
      ...(this.deps.questionStore !== undefined ? { questionStore: this.deps.questionStore } : {}),
      ...(this.deps.questionTimeoutMs !== undefined ? { questionTimeoutMs: this.deps.questionTimeoutMs } : {}),
      ...(this.deps.elicitStore !== undefined ? { elicitStore: this.deps.elicitStore } : {}),
      ...(this.deps.elicitTimeoutMs !== undefined ? { elicitTimeoutMs: this.deps.elicitTimeoutMs } : {}),
      ...(this.deps.planStore !== undefined ? { planStore: this.deps.planStore } : {}),
      ...(this.deps.planTimeoutMs !== undefined ? { planTimeoutMs: this.deps.planTimeoutMs } : {}),
      emitEvent: (event) => safeEmit(this.deps.store, event),
    });
  }

  /**
   * Detect if any tool result contains a handoff signal.
   * Returns the first handoff found, or undefined if none.
   */
  private detectHandoff(
    results: PromiseSettledResult<{ tc: ToolExecutionPlan; result: string; reason?: string; output?: unknown }>[],
  ): { tc: ToolExecutionPlan; signal: HandoffSignal } | undefined {
    for (const settled of results) {
      if (settled.status !== "fulfilled") continue;
      const r = settled.value;
      if (r.result !== "success" || !r.output) continue;

      // Check for the handoff marker on the output object. `createHandoff`
      // (core) sets a symbol-keyed flag AND a plain `__handoff` data field.
      // The symbol resolves via the global Symbol.for registry, so this check
      // works across the package boundary without importing core.
      const output = r.output as Record<string, unknown>;
      const symbolFlag = (r.output as Record<PropertyKey, unknown>)[Symbol.for("@vinhnt-sdk/core/handoff")];
      if (output && typeof output === "object" && (symbolFlag === true || output.__handoff === true)) {
        return {
          tc: r.tc,
          signal: {
            type: "handoff",
            targetAgentId: output.targetAgentId as AgentId,
            reason: output.reason as string,
            summary: output.summary as string | undefined,
            context: output.context as Record<string, unknown> | undefined,
          },
        };
      }
    }
    return undefined;
  }

  private async handleApproval(
    permResult: PermissionCheckResult, tc: ToolExecutionPlan, toolCtx: ToolContext,
    runId: RunId, ctx: RequestContext, _sessionId: string | undefined,
    messages: ChatMessage[], selfApproving?: boolean,
  ): Promise<boolean> {
    return handleApprovalFn(permResult, tc, toolCtx, runId, ctx, _sessionId, messages, {
      store: this.deps.store,
      permissionGate: this.deps.permissionGate,
      pluginManager: this.deps.pluginManager,
      currentAgent: this.agentFor(runId),
      addSessionMessage: this.deps.addSessionMessage,
    }, selfApproving);
  }

  private async runSelfCorrection(
    tc: ToolExecutionPlan, messages: ChatMessage[], recentCalls: RecentCall[],
    step: number, runId: RunId, ctx: RequestContext,
    runAbort: AbortController, toolCtx: ToolContext, errorMsg: string,
    runModel: ModelProvider,
    selfCorrectTokens: { input: number; output: number },
  ): Promise<boolean> {
    return runSelfCorrectionFn(tc, messages, recentCalls, step, runId, ctx, runAbort, toolCtx, errorMsg, runModel, {
      store: this.deps.store,
      modelCaller: this.deps.modelCaller,
      maxSelfCorrectAttempts: this.deps.maxSelfCorrectAttempts,
      doomLoopThreshold: this.deps.doomLoopThreshold,
      ...(this.deps.loopDetection !== undefined ? { loopDetection: this.deps.loopDetection } : {}),
      findTool: this.deps.findTool,
      permissionGate: this.deps.permissionGate,
      pluginManager: this.deps.pluginManager,
      ...(this.deps.guards !== undefined ? { guards: this.deps.guards } : {}),
      currentAgent: this.agentFor(runId),
    }, selfCorrectTokens);
  }
}
