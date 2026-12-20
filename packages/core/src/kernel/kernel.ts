import type { RequestContext, RunId, AgentId, AgentConfig, AgentBehaviourMode, KnownRunEvent, AgentEvent } from "@vinhnt-sdk/schema";
import { ValidationError, AgentNotFoundError, ConfigurationError, RunNotFoundError, getLogger } from "@vinhnt-sdk/schema";
import type { MessageContentPart } from "../model.js";
import type { ModelProvider } from "../model.js";
import type { SessionRuntimeState } from "@vinhnt-sdk/session";
import { restoreRunFromStore, findActiveSessionIds, sessionStateFromRunState } from "@vinhnt-sdk/session";
import type { SerializedRunState } from "@vinhnt-sdk/session";
import type { RunEventStore, SessionStore } from "@vinhnt-sdk/session";
import type { AgentRegistry } from "../agent/agent-registry.js";
import type { ToolDefinition, ToolRegistry, ToolProviderRegistry } from "@vinhnt-sdk/tools";
import type { ModelRegistry } from "../model.js";
import { zodSchemaToNestedJsonSchema } from "@vinhnt-sdk/tools";
import type { PluginManager } from "../plugin.js";
import type { ConversationCompactor } from "@vinhnt-sdk/session";
import type { ContextRegistry } from "../system-context/types.js";
import { createRedactingLogger } from "@vinhnt-sdk/guard";

import type { SubAgentParams } from "../agent/agent-factory.js";
import type { DomainManifest } from "@vinhnt-sdk/tools";
import type { TerminationPolicy } from "@vinhnt-sdk/step-executor";
import { wildcardMatch } from "@vinhnt-sdk/schema";
import { getBehaviourProfile } from "../agent/behaviour-profiles.js";
import type { EventBus } from "@vinhnt-sdk/event";
import { DEFAULT_MAX_STEPS, DEFAULT_MAX_TOOL_CALLS_PER_STEP, DOOM_LOOP_THRESHOLD } from "@vinhnt-sdk/step-executor";

/** Default thinking prompt for reasoning steps. Exported for user override. */
export const DEFAULT_THINKING_PROMPT = "Analyze the user's request and the conversation context. Think step by step about what needs to be done. Output your reasoning.";

/** Default maximum tokens per LLM response. */
export const DEFAULT_MAX_TOKENS = 4096;
/** Default per-step timeout in ms. */
export const DEFAULT_STEP_TIMEOUT = 120_000;
/** Default maximum self-correction attempts per step. */
export const DEFAULT_MAX_SELF_CORRECT_ATTEMPTS = 3;
/** Default maximum sub-agent nesting depth. */
export const DEFAULT_MAX_SUB_AGENT_DEPTH = 3;
/** Default compaction threshold ratio (0-1). */
// P6.6: single owner of the default lives in context-budget; re-exported here
// for backwards compatibility with kernel.js importers.
import { DEFAULT_COMPACTION_THRESHOLD, DEFAULT_CONTEXT_BUDGET } from "../context/context-budget.js";
export { DEFAULT_COMPACTION_THRESHOLD };

import { RunStateMachine } from "@vinhnt-sdk/step-executor";
import type { RunState } from "@vinhnt-sdk/step-executor";
import { PermissionGate, type ApprovalDecision } from "@vinhnt-sdk/step-executor";
import type { PermissionMode, PermissionClassifier } from "@vinhnt-sdk/permission";
import { ModelCaller } from "@vinhnt-sdk/llm";
import { StepExecutor } from "@vinhnt-sdk/step-executor";
import { FileSnapshotRecorder } from "@vinhnt-sdk/step-executor";
import { ToolSaga } from "@vinhnt-sdk/tools";
import { createRunContext, type RunContext } from "@vinhnt-sdk/step-executor";
import { CircuitBreaker } from "@vinhnt-sdk/step-executor";
import { KernelError } from "@vinhnt-sdk/step-executor";
import type { KernelErrorCode } from "@vinhnt-sdk/step-executor";
import { runLoop as executeRunLoop } from "./run-loop.js";
import type { RunLoopDeps, RunLoopResult } from "./run-loop.js";
import { compactMessages, type CompactionOutcome } from "./compaction.js";
import { HandoffTracker } from "./handoff.js";
import { LifecycleManager, type LifecycleResource } from "./lifecycle-manager.js";
import {
  emitEvent as sessionEmit,
  addSessionMessage as sessionAddMessage,
  emitCompletedWithSession as sessionEmitCompleted,
  emitFail as sessionEmitFail,
  buildAgentIdentity,
  type KernelSessionDeps,
  type SessionMessageExtra,
} from "./kernel-session.js";
import {
  runAgent as runSubAgent,
  runAgentsParallel as runSubAgentsParallel,
  createSubAgentAndRegister,
  type SubAgentRunnerDeps,
  type SubAgentExecutionOptions,
} from "./sub-agent-runner.js";
import type { AgentKernelConfig, RunHandle, AgentRunHandle, AgentRunResult } from "./kernel-types.js";
import { normalizeConfig } from "./kernel-types.js";
export type { AgentKernelConfig, RunState, KernelErrorCode };
export { CircuitBreaker, CircuitBreakerOpenError, type CircuitState, type CircuitBreakerOptions } from "@vinhnt-sdk/step-executor";
export { KernelError } from "@vinhnt-sdk/step-executor";

/** Mirrored pending-input entry (RV-21). `persisted` resolves once the row exists. */
interface PendingInputEntry {
  text: string;
  persisted?: Promise<{ sessionId: string; messageId: string; admittedSeq: number }>;
}

/** Options for {@link AgentKernel.runCompaction}. */
export interface RunCompactionOptions {
  /** Compact this active run's state; omit to compact the idle kernel state. */
  readonly runId?: RunId;
  /** Session id used for the durable summary marker (idle compaction). */
  readonly sessionId?: string;
  /** Bypass the token threshold. Default false. */
  readonly force?: boolean;
  /** Abort signal for direct/idle compaction. */
  readonly signal?: AbortSignal;
}

/** Result of a manual/idle compaction request. */
export interface RunCompactionResult {
  readonly status: "queued" | "compacted" | "skipped" | "stale" | "no_compactor" | "no_state";
  readonly reason?: CompactionOutcome["reason"];
  readonly originalCount?: number;
  readonly compressedCount?: number;
}

/**
 * Core agent orchestration — run loop, permission gate, tool execution, sub-agent spawning.
 * Composition root for all run-time services. Each call to `run()` creates a tracked
 * run lifecycle with abort support and session integration.
 */
export class AgentKernel {
  private readonly modelCaller: ModelCaller;
  private readonly permissionGate: PermissionGate;
  private readonly fileSnapshots: import("@vinhnt-sdk/step-executor").FileSnapshotRecorder | undefined;
  private readonly stateMachine: RunStateMachine;
  private readonly store: RunEventStore;
  private readonly tools: ToolDefinition[] = [];
  private readonly domainManifests = new Map<string, DomainManifest>();
  private maxSteps: number;
  private maxTokens: number;
  private readonly maxToolCallsPerStep: number;
  private readonly compactor: ConversationCompactor | undefined;
  private readonly systemContext: ContextRegistry | undefined;
  private thinkingBudget: number;
  private readonly selfCorrectOnFailure: boolean;
  private readonly maxSelfCorrectAttempts: number;
  private readonly maxSubAgentDepth: number;
  private readonly sessionStore: SessionStore | undefined;
  private readonly agentRegistry: AgentRegistry | undefined;
  private readonly pluginManager: PluginManager | undefined;
  private readonly eventBus: EventBus | undefined;
  private sessionState: SessionRuntimeState | undefined;
  private readonly toolRegistry: ToolRegistry | undefined;
  private readonly toolProviderRegistry: ToolProviderRegistry | undefined;
  private readonly modelRegistry: ModelRegistry | undefined;
  private readonly modelRouting: import("./kernel-types.js").ModelRoutingConfig | undefined;
  private readonly contextBudget: import("../context/context-budget.js").ContextBudget | undefined;
  /** Configured modelSettings.toolChoice — surfaced to the run-loop for reset_tool_choice. */
  private readonly toolChoice: import("@vinhnt-sdk/schema").ToolChoice | undefined;
  /** reset_tool_choice (default true): after tools ran, downgrade required→auto. */
  private readonly resetToolChoice: boolean;
  /** G3.1 — GenAI tracing config (span recording + optional OTLP export). */
  private readonly tracing: import("./run-tracing.js").TracingConfig | undefined;
  private readonly sessionTitleGenerator: ((prompt: string) => Promise<string>) | undefined;
  private saga: ToolSaga;
  private readonly runSagas = new Map<RunId, ToolSaga>();
  /** Per-run handoff tracker — cycle + max-depth guard for agent swaps. */
  private readonly handoffTrackers = new Map<RunId, HandoffTracker>();
  private readonly stepExecutor: StepExecutor;
  private currentAgent: AgentConfig | undefined;
  private currentDepth = 0;
  private agentChain = new Set<AgentId>();
  private cachedTools: readonly ToolDefinition[] | null = null;
  private cachedToolsAgentId: string | undefined;
  private stepTimeout: number;
  private readonly doomLoopThreshold: number;
  /** P1-5: bare-name deny → hide tool from model tools[] snapshot (default true). */
  private bareDenyHidesTool: boolean;
  /** P1-5: always-omit globs for the model-facing tools[] snapshot. */
  private hideFromModel: readonly string[] | undefined;
  private compactionThreshold: number | undefined;
  /** Manual compaction requests are consumed by the run loop at a step boundary. */
  private readonly compactionRequests = new Map<RunId, boolean>();
  private readonly termination: TerminationPolicy | undefined;
  private circuitBreaker: CircuitBreaker;
  private readonly inputGuardrails: readonly import("@vinhnt-sdk/guardrails").Guardrail[];
  private readonly outputGuardrails: readonly import("@vinhnt-sdk/guardrails").Guardrail[];
  /** P3.1: monotonic tool guards wired into the step executor. */
  private readonly toolGuards: readonly import("@vinhnt-sdk/guard").ToolGuard[];
  /** P3.3: sandbox mode (`sandbox.mode`) forwarded to tools via ToolContext.sandboxScope. */
  private readonly sandboxMode: string | undefined;
  private readonly outputType: 'text' | import("zod").ZodTypeAny;
  private readonly workspaceRoot: string | undefined;
  private readonly sessionDeps: KernelSessionDeps;
  private readonly subAgentDeps: SubAgentRunnerDeps;
  private readonly runSessionStates = new Map<RunId, SessionRuntimeState | undefined>();
  /** runId → sessionId for pending-input persistence (RV-21). */
  private readonly runSessionIds = new Map<RunId, string>();
  /** FIFO mirror of the state-machine input queue, used to mark promotion (RV-21). */
  private readonly runPendingEntries = new Map<RunId, PendingInputEntry[]>();
  /** Per-session monotonic admitted-seq allocator, seeded from the store lazily (RV-21). */
  private readonly nextAdmittedSeq = new Map<string, number>();
  /** Per-session serialized write chain so admitted seqs stay FIFO-consistent (RV-21). */
  private readonly inputWriteChains = new Map<string, Promise<unknown>>();
  /** Per-run execution context — keeps parallel runs' agent/depth/chain/tools isolated. */
  private readonly runContexts = new Map<RunId, RunContext>();
  private readonly lifecycleManager: LifecycleManager;

  constructor(config: AgentKernelConfig) {
    const normalized = normalizeConfig(config as unknown as Record<string, unknown>);

    // Validate config values
    if (normalized.maxSteps !== undefined && normalized.maxSteps < 1) {
      throw new ValidationError("maxSteps must be >= 1");
    }
    if (normalized.maxTokens !== undefined && normalized.maxTokens < 1) {
      throw new ValidationError("maxTokens must be >= 1");
    }
    if (normalized.stepTimeout !== undefined && normalized.stepTimeout < 1000) {
      throw new ValidationError("stepTimeout must be >= 1000ms");
    }
    if (normalized.maxToolCallsPerStep !== undefined && normalized.maxToolCallsPerStep < 1) {
      throw new ValidationError("maxToolCallsPerStep must be >= 1");
    }
    if (normalized.doomLoopThreshold !== undefined && normalized.doomLoopThreshold < 1) {
      throw new ValidationError("doomLoopThreshold must be >= 1");
    }
    if (normalized.compactionThreshold !== undefined && (normalized.compactionThreshold < 0 || normalized.compactionThreshold > 1)) {
      throw new ValidationError("compactionThreshold must be between 0 and 1");
    }

    this.store = normalized.store;
    this.maxSteps = normalized.maxSteps ?? DEFAULT_MAX_STEPS;
    this.maxToolCallsPerStep = normalized.maxToolCallsPerStep ?? DEFAULT_MAX_TOOL_CALLS_PER_STEP;
    this.compactor = normalized.compactor ?? undefined;
    this.systemContext = normalized.systemContext;
    this.thinkingBudget = normalized.thinkingBudget ?? 0;
    this.selfCorrectOnFailure = normalized.selfCorrectOnFailure ?? false;
    this.maxSelfCorrectAttempts = normalized.maxSelfCorrectAttempts ?? DEFAULT_MAX_SELF_CORRECT_ATTEMPTS;
    this.maxSubAgentDepth = normalized.maxSubAgentDepth ?? DEFAULT_MAX_SUB_AGENT_DEPTH;
    this.sessionStore = normalized.sessionStore;
    this.agentRegistry = normalized.agentRegistry;
    this.pluginManager = normalized.pluginManager;
    this.eventBus = normalized.eventBus;
    this.sessionState = normalized.sessionState;
    this.toolRegistry = normalized.toolRegistry;
    this.toolProviderRegistry = normalized.toolProviderRegistry;
    this.modelRegistry = normalized.modelRegistry;
    this.modelRouting = normalized.modelRouting;
    this.contextBudget = normalized.contextBudget
      ? (Object.freeze({
          maxContextTokens: normalized.contextBudget.maxContextTokens ?? 128_000,
          maxToolOutputChars: normalized.contextBudget.maxToolOutputChars ?? 500,
          maxSubagentOutputChars: normalized.contextBudget.maxSubagentOutputChars ?? 4096,
          sanitizeLimitChars: normalized.contextBudget.sanitizeLimitChars ?? 128_000,
          // P7.1: legacy top-level compactionThreshold seeds the budget when
          // the partial budget omits it (unified precedence without breaking
          // mixed configs that set only the legacy field).
          compactionThreshold:
            normalized.contextBudget.compactionThreshold ??
            normalized.compactionThreshold ??
            DEFAULT_COMPACTION_THRESHOLD,
        }) as import("../context/context-budget.js").ContextBudget)
      : undefined;
    this.toolChoice = normalized.modelSettings?.toolChoice;
    // Phase 7 group 2: reset_tool_choice defaults to on (OpenAI Agents parity).
    this.resetToolChoice = normalized.modelSettings?.resetToolChoice !== false;
    // G3.1: gen_ai.* span recording (defaults on inside the run-loop; this
    // carries config such as contentMode/otlp/onSpans through to each run).
    this.tracing = normalized.tracing;
    this.sessionTitleGenerator = normalized.sessionTitleGenerator;
    this.stepTimeout = normalized.stepTimeout ?? DEFAULT_STEP_TIMEOUT;
    this.doomLoopThreshold = normalized.doomLoopThreshold ?? DOOM_LOOP_THRESHOLD;
    this.compactionThreshold = normalized.compactionThreshold;
    this.termination = normalized.termination;
    this.circuitBreaker = normalized.circuitBreaker ?? new CircuitBreaker({
      ...(normalized.maxRetries !== undefined
        ? { maxRetries: normalized.maxRetries }
        : normalized.circuitBreakerOptions?.maxRetries !== undefined
          ? { maxRetries: normalized.circuitBreakerOptions.maxRetries }
          : {}),
      ...(normalized.retryBackoffMs !== undefined
        ? { backoffMs: normalized.retryBackoffMs }
        : normalized.circuitBreakerOptions?.backoffMs !== undefined
          ? { backoffMs: normalized.circuitBreakerOptions.backoffMs }
          : {}),
      ...(normalized.maxRetryBackoffMs !== undefined
        ? { maxBackoffMs: normalized.maxRetryBackoffMs }
        : normalized.circuitBreakerOptions?.maxBackoffMs !== undefined
          ? { maxBackoffMs: normalized.circuitBreakerOptions.maxBackoffMs }
          : {}),
    });
    this.inputGuardrails = normalized.inputGuardrails ?? [];
    this.outputGuardrails = normalized.outputGuardrails ?? [];
    this.toolGuards = normalized.guards ?? [];
    this.sandboxMode = normalized.sandbox?.mode;
    this.outputType = normalized.outputType ?? 'text';
    this.workspaceRoot = normalized.workspaceRoot;

    // Derive responseFormat from outputType if it's a Zod schema
    let effectiveResponseFormat = normalized.modelSettings?.responseFormat;
    if (this.outputType !== 'text' && !effectiveResponseFormat) {
      const jsonSchema = zodSchemaToNestedJsonSchema(this.outputType);
      if (jsonSchema) {
        effectiveResponseFormat = {
          type: "json_schema",
          jsonSchema: { name: "structured_output", schema: jsonSchema, strict: true },
        };
      } else {
        // Fallback: basic json_object format
        effectiveResponseFormat = { type: "json_object" };
      }
    }
    this.saga = new ToolSaga();
    this.stateMachine = new RunStateMachine();
    this.permissionGate = new PermissionGate({
      store: normalized.store,
      ...(normalized.eventBus !== undefined ? { eventBus: normalized.eventBus } : {}),
      // Core's PluginManager structurally satisfies the step-executor hook
      // contract (named generic fireHook — castable, matches by design).
      pluginManager: normalized.pluginManager as import("@vinhnt-sdk/step-executor").StepExecutorPluginHooks | undefined,
      approvalStore: normalized.permissions?.approvalStore,
      ...(normalized.permissions?.autoApprovalEnabled !== undefined
        ? { autoApprovalEnabled: normalized.permissions.autoApprovalEnabled }
        : {}),
      ...(normalized.permissions?.permissionMode !== undefined
        ? { permissionMode: normalized.permissions.permissionMode }
        : {}),
      ...(normalized.permissions?.permissionClassifier !== undefined
        ? { permissionClassifier: normalized.permissions.permissionClassifier }
        : {}),
      ...(normalized.permissions?.approvalTimeoutMs !== undefined
        ? { approvalTimeoutMs: normalized.permissions.approvalTimeoutMs }
        : {}),
    });
    this.bareDenyHidesTool = normalized.permissions?.bareDenyHidesTool !== false;
    this.hideFromModel = normalized.permissions?.hideFromModel;
    if (normalized.permissions?.globalPermissionRules) {
      this.permissionGate.setGlobalRules(normalized.permissions.globalPermissionRules);
    }
    if (normalized.permissions?.permissionRiskDefaults) {
      this.permissionGate.setRiskOverrides(normalized.permissions.permissionRiskDefaults as Partial<Record<string, ApprovalDecision>>);
    }
    if (normalized.permissions?.topLevelPermissionRules) {
      this.permissionGate.setTopLevelRules(normalized.permissions.topLevelPermissionRules);
    }
    this.maxTokens = normalized.maxTokens ?? DEFAULT_MAX_TOKENS;
    const maxTokens = this.maxTokens;
    const thinkingPrompt = normalized.thinkingPrompt ?? DEFAULT_THINKING_PROMPT;
    // P1-N: wire the redacting logger into the kernel so every log line that
    // passes through it (e.g. model-caller diagnostics) is scrubbed of secrets.
    const rawLogger = normalized.logger;
    const redactingLogger = rawLogger
      ? {
          debug: createRedactingLogger(rawLogger.debug.bind(rawLogger)),
          info: createRedactingLogger(rawLogger.info.bind(rawLogger)),
          warn: createRedactingLogger(rawLogger.warn.bind(rawLogger)),
          error: createRedactingLogger(rawLogger.error.bind(rawLogger)),
        }
      : undefined;
    this.modelCaller = new ModelCaller({
      defaultModel: normalized.model,
      modelRegistry: normalized.modelRegistry,
      maxTokens,
      thinkingBudget: this.thinkingBudget,
      thinkingPrompt,
      ...(normalized.captureRequestSnapshot !== undefined
        ? { captureRequestSnapshot: normalized.captureRequestSnapshot }
        : {}),
      // LLM generation settings (from nested modelSettings)
      ...(normalized.modelSettings?.temperature !== undefined ? { temperature: normalized.modelSettings.temperature } : {}),
      ...(normalized.modelSettings?.topP !== undefined ? { topP: normalized.modelSettings.topP } : {}),
      // Core's PluginManager structurally satisfies the model-caller hook
      // contract (named generic fireHook — castable, matches by design).
      pluginManager: normalized.pluginManager as import("@vinhnt-sdk/llm").ModelCallerPluginHooks | undefined,
      logger: redactingLogger,
      emitEvent: (event, persist) => this.emitEvent(event, persist),
      modelForRun: (runId) => this.stateMachine.getModelForRun(runId),
      setModelForRun: (runId, model) => this.stateMachine.setModelForRun(runId, model),
      getAvailableTools: (runId) => this.getAvailableTools(runId),
      ...(normalized.modelSettings?.toolChoice !== undefined ? { toolChoice: normalized.modelSettings.toolChoice } : {}),
      ...(normalized.modelSettings?.parallelToolCalls !== undefined ? { parallelToolCalls: normalized.modelSettings.parallelToolCalls } : {}),
      ...(normalized.modelSettings?.presencePenalty !== undefined ? { presencePenalty: normalized.modelSettings.presencePenalty } : {}),
      ...(normalized.modelSettings?.frequencyPenalty !== undefined ? { frequencyPenalty: normalized.modelSettings.frequencyPenalty } : {}),
      ...(effectiveResponseFormat !== undefined ? { responseFormat: effectiveResponseFormat } : {}),
    });

    // Validate default model has non-empty model string (fail-closed)
    const defaultModel = this.modelCaller.getDefaultModel();
    if (!defaultModel?.model?.trim()) {
      throw new ConfigurationError("AgentKernel requires a defaultModel with non-empty model string");
    }
    // G7.2: per-step file snapshots (opt-in — omit/false = off).
    if (normalized.fileSnapshot !== undefined && normalized.fileSnapshot !== false) {
      const cfg = typeof normalized.fileSnapshot === "object" ? normalized.fileSnapshot : {};
      this.fileSnapshots = new FileSnapshotRecorder({
        ...cfg,
        ...(cfg.workspaceRoot === undefined && normalized.workspaceRoot !== undefined
          ? { workspaceRoot: normalized.workspaceRoot }
          : {}),
      });
    }
    const self = this;
this.stepExecutor = new StepExecutor({
      store: { emitEvent: (event, persist) => this.emitEvent(event, persist) },
      addSessionMessage: (sid, role, content, extra?: Record<string, unknown>) => this.addSessionMessage(sid, role, content, extra as SessionMessageExtra | undefined),
      pluginManager: normalized.pluginManager as import("@vinhnt-sdk/step-executor").StepExecutorPluginHooks | undefined,
      permissionGate: this.permissionGate,
      ...(normalized.questions?.questionStore !== undefined ? { questionStore: normalized.questions.questionStore } : {}),
      ...(normalized.questions?.questionTimeoutMs !== undefined ? { questionTimeoutMs: normalized.questions.questionTimeoutMs } : {}),
      ...(normalized.elicitations?.elicitStore !== undefined ? { elicitStore: normalized.elicitations.elicitStore } : {}),
      ...(normalized.elicitations?.elicitTimeoutMs !== undefined ? { elicitTimeoutMs: normalized.elicitations.elicitTimeoutMs } : {}),
      ...(normalized.plans?.planStore !== undefined ? { planStore: normalized.plans.planStore } : {}),
      ...(normalized.plans?.planTimeoutMs !== undefined ? { planTimeoutMs: normalized.plans.planTimeoutMs } : {}),
      modelCaller: this.modelCaller,
      maxToolCallsPerStep: this.maxToolCallsPerStep,
      ...(normalized.maxConcurrentToolCalls !== undefined ? { maxConcurrentToolCalls: normalized.maxConcurrentToolCalls } : {}),
      maxSelfCorrectAttempts: this.maxSelfCorrectAttempts,
      selfCorrectOnFailure: this.selfCorrectOnFailure,
      doomLoopThreshold: this.doomLoopThreshold,
      ...(normalized.loopDetection !== undefined ? { loopDetection: normalized.loopDetection } : {}),
      ...(normalized.permissions?.externalDirectoryAccess !== undefined ? { externalDirectoryAccess: normalized.permissions.externalDirectoryAccess } : {}),
      ...(normalized.workspaceRoot !== undefined ? { workspaceRoot: normalized.workspaceRoot } : {}),
      currentAgent: this.currentAgent,
      saga: this.saga,
      agentForRun: (runId) => this.runContexts.get(runId)?.agent,
      sagaForRun: (runId) => this.runContexts.get(runId)?.saga ?? this.saga,
      findTool: (name, runId) => self.findTool(name, runId),
      hasTool: (name) => self.hasTool(name),
      ...(normalized.redactToolOutputs !== undefined ? { redactToolOutputs: normalized.redactToolOutputs } : {}),
      ...(this.toolGuards.length > 0 ? { guards: this.toolGuards } : {}),
      ...(this.fileSnapshots !== undefined ? { fileSnapshots: this.fileSnapshots } : {}),
      ...(this.sandboxMode !== undefined ? { sandboxMode: this.sandboxMode } : {}),
      // P7.1: contextBudget.maxToolOutputChars is COMPRESSOR-oriented (500,
      // via budgetToCompressorFields → maxToolOutputLength) — do NOT wire it
      // to step-executor's live tool-output cap (default 100_000): conflating
      // the two would truncate live tool output 200× when a budget is passed.
      ...(this.contextBudget !== undefined ? { sanitizeLimitChars: this.contextBudget.sanitizeLimitChars } : {}),
    });
    if (normalized.tools) {
      this.tools = [...normalized.tools];
    }

    this.sessionDeps = {
      store: this.store,
      ...(this.eventBus !== undefined ? { eventBus: this.eventBus } : {}),
      ...(this.pluginManager !== undefined ? { pluginManager: this.pluginManager } : {}),
      ...(this.sessionStore !== undefined ? { sessionStore: this.sessionStore } : {}),
      modelCaller: this.modelCaller,
      saga: this.saga,
      ...(normalized.noStore ? { noStore: true } : {}),
    };

    this.subAgentDeps = {
      agentRegistry: this.agentRegistry!,
      sessionState: this.sessionState,
      stateMachine: this.stateMachine,
      store: this.store,
      modelCaller: this.modelCaller,
      maxSubAgentDepth: this.maxSubAgentDepth,
      currentAgentRef: {
        get value() { return self.activeRunContext()?.agent ?? self.currentAgent; },
        set value(v) {
          const rc = self.activeRunContext();
          if (rc) { rc.agent = v; rc.cachedTools = null; rc.cachedToolsAgentId = undefined; }
          else { self.currentAgent = v; }
        },
      },
      currentDepthRef: {
        get value() { return self.activeRunContext()?.depth ?? self.currentDepth; },
        set value(v) {
          const rc = self.activeRunContext();
          if (rc) rc.depth = v;
          else self.currentDepth = v;
        },
      },
      agentChainRef: {
        get value() { return self.activeRunContext()?.agentChain ?? self.agentChain; },
        set value(v) {
          const rc = self.activeRunContext();
          if (rc) rc.agentChain = v;
          else self.agentChain = v;
        },
      },
      runFn: (prompt, ctx, sessionId, _agentOverride, sessionState) => this.run(prompt, ctx, sessionId, undefined, _agentOverride, sessionState),
      runContextFor: (runId) => this.runContexts.get(runId),
      runSessionStateFor: (runId) => this.runSessionStates.get(runId),
    };

    this.lifecycleManager = new LifecycleManager();
  }

  /** Register a tool definition for the agent to call. Invalidates tool cache. */
  registerTool(tool: ToolDefinition): void {
    if (this.toolRegistry) {
      this.toolRegistry.register(tool);
    } else {
      this.tools.push(tool);
    }
    this.cachedTools = null;
  }

  /** Register a named domain manifest (tool membership) for agent `domains` filtering. */
  registerDomain(manifest: DomainManifest): void {
    this.domainManifests.set(manifest.id, manifest);
    this.toolRegistry?.registerDomain(manifest);
    this.cachedTools = null;
  }

  /** Resolve the domain a tool belongs to, or undefined if it is a core tool. */
  private domainFor(toolId: string): string | undefined {
    const viaRegistry = this.toolRegistry?.domainFor(toolId);
    if (viaRegistry) return viaRegistry;
    for (const [domainId, manifest] of this.domainManifests) {
      if (manifest.tools.some((t) => t.id === toolId)) return domainId;
    }
    return undefined;
  }

  /** Resolve the manifest for a domain id, or undefined. */
  private manifestFor(domainId: string): DomainManifest | undefined {
    return (
      this.toolRegistry?.getDomains().find((m) => m.id === domainId) ??
      this.domainManifests.get(domainId)
    );
  }

  private emitEvent(event: Omit<KnownRunEvent, "sequence">, persist = true): Promise<void> {
    return sessionEmit(this.sessionDeps, event, persist);
  }

  private addSessionMessage(sid: string | undefined, role: string, content: string, extra?: SessionMessageExtra): Promise<void> {
    return sessionAddMessage(this.sessionDeps, sid, role, content, extra);
  }

  private getAvailableTools(runId?: RunId): readonly ToolDefinition[] {
    const rc = runId ? this.runContexts.get(runId) : undefined;
    const target = rc?.agent ?? this.currentAgent;
    const agentId = target?.id;
    const cachedTools = rc ? rc.cachedTools : this.cachedTools;
    const cachedToolsAgentId = rc ? rc.cachedToolsAgentId : this.cachedToolsAgentId;
    if (cachedTools && cachedToolsAgentId === agentId) {
      return cachedTools;
    }
    const caps = target?.capabilities?.tools;

    // Tool source priority: toolProviderRegistry > toolRegistry > tools[]
    let pool: readonly ToolDefinition[];
    if (this.toolProviderRegistry) {
      pool = this.toolProviderRegistry.getAllTools();
    } else {
      pool = this.toolRegistry?.list() ?? this.tools;
    }

    // Domain filter: if the agent declares `domains`, only show domain tools it
    // belongs to plus core tools (tools in no registered domain). Undefined
    // (legacy default) means no filtering — all tools visible. Per-domain
    // permission defaults (e.g. an MCP server set to "deny") remove the tool.
    const domains = target?.domains;
    if (domains !== undefined) {
      pool = pool.filter((t) => {
        const domain = this.domainFor(t.id);
        if (domain === undefined) return true; // core tool — always available
        if (!domains.includes(domain)) return false; // domain not mounted for this agent
        const defaults = this.manifestFor(domain)?.permissionDefaults;
        if (defaults) {
          const denied = defaults.some(
            (r) => r.effect === "deny" && wildcardMatch(r.action, t.id),
          );
          if (denied) return false;
        }
        return true;
      });
    }

    if (caps && caps.length > 0) {
      pool = pool.filter((t: ToolDefinition) => caps.some((c) => wildcardMatch(c, t.id)));
    }

    // Honour per-run tool selection from ctx.overrides.selection (webui composer).
    // Stored on RunContext at run start; tools may be bare ids or {id, enabled} objects.
    const toolsSel = rc?.selection?.tools;
    if (toolsSel !== undefined && toolsSel.length > 0) {
      const selectedIds = new Set<string>();
      for (const t of toolsSel) {
        if (typeof t === "string") {
          selectedIds.add(t);
        } else if (t && t.enabled !== false) {
          selectedIds.add(t.id);
        }
      }
      pool = pool.filter((t: ToolDefinition) => selectedIds.has(t.id));
    }

    // Apply behaviour mode profile (if not "build" mode, profile rules restrict tools)
    const behaviourMode = target?.behaviourMode ?? "build";
    if (behaviourMode !== "build") {
      const profile = getBehaviourProfile(behaviourMode);
      pool = pool.filter((t) => {
        for (const rule of profile.rules) {
          if (wildcardMatch(rule.target, t.id)) {
            return rule.effect === "allow";
          }
        }
        return true; // no rule matches — fall through to permission gate
      });
    }

    const result = pool.filter((t) => {
      // P1-5: explicit hideFromModel globs always omit the tool from the snapshot.
      if (this.hideFromModel && this.hideFromModel.some((p) => wildcardMatch(p, t.id))) {
        return false;
      }
      const perm = this.permissionGate.checkTool(t.id, t.risk, undefined, target);
      if (perm.allowed || perm.needsApproval) return true;
      // Hard deny (bare-name deny / deniedTools / etc.): remove from tools[]
      // when bareDenyHidesTool (default true). Pattern-scoped denies already
      // fall through as needsApproval/allowed at snapshot time (args undefined).
      return this.bareDenyHidesTool === false;
    });
    if (rc) {
      rc.cachedTools = result;
      rc.cachedToolsAgentId = agentId;
    } else {
      this.cachedTools = result;
      this.cachedToolsAgentId = agentId;
    }
    return result;
  }

  /**
   * Resolve workspace root for a run. Per-run override (ctx.overrides.workspaceRoot)
   * takes precedence over kernel-level default (AgentKernelConfig.workspaceRoot).
   */
  private resolveWorkspaceRoot(ctx: RequestContext): string | undefined {
    return ctx.overrides?.workspaceRoot ?? this.workspaceRoot;
  }

  private findTool(name: string, runId?: RunId): ToolDefinition | undefined {
    return this.getAvailableTools(runId).find((t) => t.id === name);
  }

  /** Whether a tool is registered in the underlying pool (regardless of per-agent filtering). */
  private hasTool(name: string): boolean {
    if (this.toolProviderRegistry) {
      return this.toolProviderRegistry.hasTool(name);
    }
    const pool = this.toolRegistry?.list() ?? this.tools;
    return pool.some((t) => t.id === name);
  }

  /** Switch to a named agent from the registry. Syncs permissions. */
  async useAgent(agentId: AgentId): Promise<void> {
    if (!this.agentRegistry) throw new KernelError("internal_error", "No agent registry configured");
    const agent = await this.agentRegistry.get(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    this.currentAgent = agent;
  }

  /** Directly set the active agent config (bypasses registry lookup). */
  setCurrentAgent(agent: AgentConfig): void {
    this.currentAgent = agent;
    this.cachedTools = null;
  }

  /** Create and register a new sub-agent from inline params. */
  async spawnAgent(params: SubAgentParams): Promise<AgentConfig> {
    if (!this.agentRegistry) throw new KernelError("internal_error", "No agent registry configured");
    const ref: { value: AgentConfig | undefined } = { value: this.currentAgent };
    return createSubAgentAndRegister(
      { agentRegistry: this.agentRegistry, currentAgentRef: ref },
      params,
    );
  }

  /** Current active agent config (if any). */
  getCurrentAgent(): AgentConfig | undefined {
    return this.currentAgent;
  }

  /** Switch the current agent's behaviour mode (build/plan/custom). Resets tool cache. */
  setBehaviourMode(mode: AgentBehaviourMode): void {
    if (!this.currentAgent) {
      this.currentAgent = {
        id: "default" as AgentId,
        profile: { name: "default", description: "Default agent" },
        capabilities: { streaming: true, thinking: false },
        behaviourMode: mode,
      };
    } else {
      this.currentAgent = { ...this.currentAgent, behaviourMode: mode };
    }
    this.cachedTools = null;
  }

  /** Toggle auto-approval at runtime (all tools approved without prompting). */
  setAutoApproval(enabled: boolean): void {
    this.permissionGate.setAutoApprovalEnabled(enabled);
  }

  /**
   * G5: set/replace the permission mode at runtime (undefined = no overlay).
   * Invalidates the cached tools[] snapshot — the mode changes which tools
   * survive the permission check (e.g. `plan` hides mutating tools).
   */
  setPermissionMode(mode: PermissionMode | undefined): void {
    this.permissionGate.setPermissionMode(mode);
    this.cachedTools = null;
  }

  /** G5: set/replace the `auto` classifier at runtime (undefined = risk default). */
  setPermissionClassifier(classifier: PermissionClassifier | undefined): void {
    this.permissionGate.setPermissionClassifier(classifier);
  }

  /** Get the current agent's behaviour mode (defaults to "build"). */
  getBehaviourMode(): AgentBehaviourMode {
    return this.currentAgent?.behaviourMode ?? "build";
  }

  /** Underlying agent registry (for listing/searching agents). */
  getAgentRegistry(): AgentRegistry | undefined {
    return this.agentRegistry;
  }

  /** Underlying run event store (for audit/event sourcing). */
  getEventStore(): RunEventStore {
    return this.store;
  }

  /** Delegate a prompt to a named sub-agent. Returns the agent's response text. */
  async runAgent(agentId: AgentId, prompt: string, ctx: RequestContext, sessionId?: string, parentRunId?: RunId, signal?: AbortSignal, execution?: SubAgentExecutionOptions): Promise<string> {
    if (!this.agentRegistry) throw new KernelError("internal_error", "No agent registry configured");
    return runSubAgent(this.subAgentDeps, agentId, prompt, ctx, sessionId, parentRunId, signal, execution);
  }

  /** Build the system head (agent identity + configured system prompt) for a run. */
  private buildSystemPrompt(agent: AgentConfig | undefined): string | undefined {
    const identity = buildAgentIdentity(agent);
    const systemPrompt = agent?.systemPrompt;
    const parts = [identity, systemPrompt].filter(Boolean);
    return parts.length > 0 ? parts.join("\n\n") : undefined;
  }

  /**
   * Start a new agent run. Creates a run ID, wires abort + session, and returns
   * a `RunHandle` (runId + completed promise + abort). The run loop executes
   * asynchronously — the promise resolves when the run finishes (or fails).
   *
   * An optional `sessionState` gives the run its own runtime session state
   * instead of the kernel-level one (sub-agent children fork a fresh state
   * from their parent this way, so parallel/concurrent runs never share or
   * clobber a single mutable object — P5.5).
   */
  run(prompt: string, ctx: RequestContext, sessionId?: string, userContentParts?: readonly MessageContentPart[], agentOverride?: AgentConfig, sessionState?: SessionRuntimeState): RunHandle {
    const runId = crypto.randomUUID() as RunId;
    this.stateMachine.runIdStack.push(runId);
    try {
      // S3: parent comes from the EXPLICIT ctx.parentRunId (set by sub-agent /
      // graph callers), never from stack position — a concurrent sibling at
      // at(-2) would be mistaken for a parent and bypass the session-busy
      // check via createRun's child-run rule.
      const parentRunId = ctx.parentRunId;
      const abort = this.stateMachine.createRun(runId, sessionId, parentRunId);
      if (!abort) {
        // Busy rejection — we pushed runId above, so remove it by identity
        // (a plain pop() could discard a concurrent run's entry).
        this.stateMachine.exitRun(runId);
        return {
          runId,
          completed: Promise.reject(new KernelError("session_busy", `Session "${sessionId}" is busy — concurrent run rejected`)),
          abort: () => {},
        };
      }

      this.runSessionStates.set(runId, sessionState ?? this.sessionState);

        if (sessionId) this.runSessionIds.set(runId, sessionId);

        const agent = agentOverride ?? this.currentAgent;
        if (agent) {
          this.modelCaller.resolveAgentModel(agent as { profile: { model?: string } }, runId);
        }

      // RV-40: keep the system head separate from the user prompt so the model
      // receives a real `system` message instead of a flattened user turn.
      const systemPrompt = this.buildSystemPrompt(agent);

      // Per-run saga (no instance-level mutation)
      const runSaga = new ToolSaga();

      const promise = this.runLoop(prompt, runId, ctx, abort, sessionId, userContentParts, agentOverride, runSaga, undefined, systemPrompt)
        .then(() => undefined)
        .finally(() => {
          this.stateMachine.exitRun(runId);
          this.runSessionStates.delete(runId);
          this.compactionRequests.delete(runId);
        });

      return {
        runId,
        completed: promise,
        abort: () => { abort.abort(); },
      };
    } catch (err) {
      this.stateMachine.exitRun(runId);
      throw err;
    }
  }

  /**
   * Start a run from a serialized checkpoint (G4.1 — opencode-style
   * serialize/resume). Rebuilds the runtime session state from
   * `state.messages`/`step`/`toolCallCount` and delegates to {@link run},
   * so the loop seeds `system + history + prompt`, restores step accounting
   * and persists the prompt exactly like a fresh run would.
   *
   * `state.messages` must be history BEFORE `state.prompt` (the contract of
   * `sessionState` in {@link run} — see `SerializedRunState.messages`).
   *
   * @param state   Parsed {@link SerializedRunState} checkpoint.
   * @param ctx     Request context.
   * @param options Optional agent override for this run.
   */
  runFromState(
    state: SerializedRunState,
    ctx: RequestContext,
    options?: { readonly agentOverride?: AgentConfig },
  ): RunHandle {
    return this.run(
      state.prompt,
      ctx,
      state.sessionId,
      state.userContentParts,
      options?.agentOverride,
      sessionStateFromRunState(state),
    );
  }

  /**
   * Resume a previously persisted run from durable storage (snapshot + messages).
   * Restores the run's session state (history, step counter, token counts) and
   * continues the run loop from where it stopped. Emits no `run.started` event
   * (the run has already started) and does not re-inject the original prompt.
   *
   * @param runId     The run to resume — must have persisted events in the store.
   * @param prompt    The steering prompt for the resumed run (appended as the
   *                  latest user turn).
   * @param ctx       Request context.
   * @param sessionId Optional session id — falls back to the persisted one.
   */
  async resumeRun(
    runId: RunId,
    prompt: string,
    ctx: RequestContext,
    sessionId?: string,
    agentOverride?: AgentConfig,
  ): Promise<RunHandle> {
    const restored = await restoreRunFromStore(this.store, this.sessionStore, runId);
    if (!restored) {
      return {
        runId,
        completed: Promise.reject(new RunNotFoundError(runId)),
        abort: () => {},
      };
    }

    const resolvedSessionId = restored.sessionId ?? sessionId;
    this.stateMachine.runIdStack.push(runId);
    try {
      // S3: explicit parent only — see run() above.
      const parentRunId = ctx.parentRunId;
      const abort = this.stateMachine.createRun(runId, resolvedSessionId, parentRunId);
      if (!abort) {
        // Busy rejection — drop OUR entry by identity (no blind pop).
        this.stateMachine.exitRun(runId);
        return {
          runId,
          completed: Promise.reject(new KernelError("session_busy", `Session "${resolvedSessionId}" is busy — concurrent run rejected`)),
          abort: () => {},
        };
      }

      this.runSessionStates.set(runId, restored.sessionState);

      if (resolvedSessionId) this.runSessionIds.set(runId, resolvedSessionId);

      const agent = agentOverride ?? this.currentAgent;
      if (agent) {
        this.modelCaller.resolveAgentModel(agent as { profile: { model?: string } }, runId);
      }

      // RV-40: keep the system head separate from the steering prompt.
      const systemPrompt = this.buildSystemPrompt(agent);

      const runSaga = new ToolSaga();

      const promise = this.runLoop(prompt, runId, ctx, abort, resolvedSessionId, undefined, agentOverride, runSaga, true, systemPrompt)
        .then(() => undefined)
        .finally(() => {
          this.stateMachine.exitRun(runId);
          this.runSessionStates.delete(runId);
          this.compactionRequests.delete(runId);
        });

      return {
        runId,
        completed: promise,
        abort: () => { abort.abort(); },
      };
    } catch (err) {
      this.stateMachine.exitRun(runId);
      throw err;
    }
  }

  /** Reconstruct session IDs with non-terminal runs from the event store (for restart recovery). */
  async getActiveSessionIds(): Promise<string[]> {
    return findActiveSessionIds(this.store);
  }

  /**
   * G5 lifecycle: end a session — fires the `onSessionEnd` plugin hook so
   * plugins can flush memory/cleanup. The host application decides when a
   * session is over (session persistence lives in the app's SessionStore);
   * a missing plugin manager is a no-op.
   */
  async endSession(sessionId: string): Promise<void> {
    await this.pluginManager?.fireHook("onSessionEnd", { sessionId });
  }

  /**
   * Force or threshold-check a compaction pass.
   *
   * For an active `runId` the request is queued and consumed by the run loop at
   * the next step boundary — never applied mid-stream, so a later step cannot be
   * silently rewritten while the current response is still being assembled.
   * With no active run the idle kernel state is compacted directly.
   *
   * The compactor result is accepted only if the state generation did not
   * change while compaction was running; otherwise it is reported as `stale`.
   */
  async runCompaction(options: RunCompactionOptions = {}): Promise<RunCompactionResult> {
    const force = options.force === true;

    if (options.runId !== undefined) {
      if (!this.runSessionStates.has(options.runId)) {
        return { status: "no_state" };
      }
      if (!this.compactor) {
        return { status: "no_compactor" };
      }
      const pendingForce = this.compactionRequests.get(options.runId) ?? false;
      this.compactionRequests.set(options.runId, pendingForce || force);
      return { status: "queued" };
    }

    // Without a run id, never touch a state that an active run might rewrite.
    if (this.runSessionStates.size > 0) {
      return { status: "skipped", reason: "active_run" };
    }

    const state = this.sessionState;
    if (!state) return { status: "no_state" };
    if (!this.compactor) return { status: "no_compactor" };

    const result = await compactMessages({
      messages: state.messages,
      runModel: this.modelCaller.getDefaultModel(),
      compactor: this.compactor,
      force,
      trigger: force ? "manual" : "auto",
      ...(this.contextBudget ? { contextBudget: this.contextBudget } : {}),
      ...(this.compactionThreshold !== undefined ? { compactionThreshold: this.compactionThreshold } : {}),
      ...(this.pluginManager ? { pluginManager: this.pluginManager } : {}),
      signal: options.signal ?? new AbortController().signal,
      ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
      state,
      addSessionMessage: (sid, role, content, extra) =>
        this.addSessionMessage(sid, role, content, extra as SessionMessageExtra | undefined),
    });

    if (result.outcome.didCompact) {
      state.resetMessages(result.messages);
      return {
        status: "compacted",
        originalCount: result.outcome.originalCount,
        compressedCount: result.outcome.compressedCount,
      };
    }

    if (result.outcome.reason === "stale_generation") {
      return { status: "stale", reason: result.outcome.reason };
    }
    if (result.outcome.reason === "no_compactor") {
      return { status: "no_compactor", reason: result.outcome.reason };
    }
    return {
      status: "skipped",
      ...(result.outcome.reason !== undefined ? { reason: result.outcome.reason } : {}),
      originalCount: result.outcome.originalCount,
      compressedCount: result.outcome.compressedCount,
    };
  }

  /**
   * G7.2: list captured file pre-images (empty when `fileSnapshot` is off).
   * Filter by `runId`/`step`/`path`/`toolCallId`.
   */
  getFileSnapshots(filter?: import("@vinhnt-sdk/step-executor").FileSnapshotFilter): readonly import("@vinhnt-sdk/step-executor").FileSnapshot[] {
    return this.fileSnapshots?.list(filter) ?? [];
  }

  /**
   * G7.2: undo captured file pre-images newest-first (existing files restored,
   * tool-created files removed). No-op result when `fileSnapshot` is off.
   * Filter by `runId`/`step`/`path`/`toolCallId` — an empty filter undoes
   * every not-yet-undone snapshot.
   */
  async undoFileSnapshots(
    filter?: import("@vinhnt-sdk/step-executor").FileSnapshotFilter,
  ): Promise<import("@vinhnt-sdk/step-executor").FileSnapshotUndoResult> {
    if (this.fileSnapshots === undefined) return { restored: [], skipped: [] };
    return this.fileSnapshots.undo(filter ?? {});
  }

  /**
   * Start a new agent run with full lifecycle management.
   * Returns an AgentRunHandle with cancel, status, and event streaming.
   *
   * @example
   * ```typescript
   * const ctx = { requestId: "req-1", traceId: "trace-1", actorId: "user-1", tenantId: "default" };
   * const handle = kernel.createRunHandle("Write a hello world program", ctx);
   * 
   * // Wait for completion
   * const result = await handle.completed;
   * console.log(result.status); // "succeeded"
   * 
   * // Or cancel
   * handle.cancel();
   * 
   * // Stream events
   * for await (const event of handle.events()) {
   *   console.log(event.type);
   * }
   * ```
   */
  createRunHandle(
    prompt: string,
    ctx: RequestContext,
    sessionId?: string,
    userContentParts?: readonly MessageContentPart[],
    agentOverride?: AgentConfig,
  ): AgentRunHandle {
    const runId = crypto.randomUUID() as RunId;
    this.stateMachine.runIdStack.push(runId);
    
    let cancelled = false;
    let completed = false;
    let result: AgentRunResult | undefined;
    const eventHandlers = new Set<(event: AgentEvent) => void>();
    const abortController = new AbortController();
    
    const self = this;
    
    // Create the run promise
    const runPromise = (async () => {
      try {
        // S3: explicit parent only — never derive from stack position.
        const parentRunId = ctx.parentRunId;
        const abort = this.stateMachine.createRun(runId, sessionId, parentRunId);
        if (!abort) {
          throw new KernelError("session_busy", `Session "${sessionId}" is busy`);
        }
        // Wire the handle's cancel() into the controller the run loop listens on.
        abortController.signal.addEventListener("abort", () => abort.abort(), { once: true });
        // RV-7: if cancel() was called before this listener attached (sync call
        // right after createRunHandle), the abort signal is already fired — replay
        // it so the run converges on the single `cancelled` terminal outcome.
        if (abortController.signal.aborted) abort.abort();

      this.runSessionStates.set(runId, this.sessionState);

        if (sessionId) this.runSessionIds.set(runId, sessionId);

        const agent = agentOverride ?? this.currentAgent;
        if (agent) {
          this.modelCaller.resolveAgentModel(agent as { profile: { model?: string } }, runId);
        }

        // RV-40: keep the system head separate from the user prompt.
        const systemPrompt = this.buildSystemPrompt(agent);

        // Per-run saga (no instance-level mutation)
        const runSaga = new ToolSaga();

        // Emit agent.started event
        const startEvent: AgentEvent = {
          type: "agent.started",
          timestamp: new Date().toISOString(),
          runId,
          prompt,
          ...(agent?.profile?.model !== undefined ? { model: agent.profile.model } : {}),
        };
        eventHandlers.forEach(h => h(startEvent));

        // Run the loop — it reports its terminal status through the return value.
        const { totalSteps, status: runStatus, totalInputTokens, totalOutputTokens, durationMs: loopDurationMs, structuredOutput, output: loopOutput, error: loopError } = await this.runLoop(prompt, runId, ctx, abort, sessionId, userContentParts, agentOverride, runSaga, undefined, systemPrompt);

        completed = true;
        // RV-7: runLoop reports its own terminal status; the local `cancelled`
        // flag (handle.cancel()) agrees whenever the run was cancelled. Never
        // let a cancelled run be coerced into "succeeded".
        const finalStatus = cancelled || runStatus === "cancelled"
          ? "cancelled"
          : runStatus === "failed" ? "failed" : "succeeded";
        result = {
          runId,
          status: finalStatus,
          // Final assistant text — success only (mirrors run.completed data.output).
          ...(finalStatus === "succeeded" && loopOutput !== undefined ? { output: loopOutput } : {}),
          // Surface the run-loop failure reason (HTTP 400, max steps, budget...)
          // instead of consumers falling back to a generic "Agent run failed".
          ...(loopError !== undefined ? { error: loopError } : {}),
          ...(structuredOutput !== undefined ? { structuredOutput } : {}),
          usage: {
            totalSteps,
            ...(totalInputTokens !== undefined ? { inputTokens: totalInputTokens } : {}),
            ...(totalOutputTokens !== undefined ? { outputTokens: totalOutputTokens } : {}),
            ...(loopDurationMs !== undefined ? { durationMs: loopDurationMs } : {}),
          },
        };

        // Emit agent.completed event
        const completeEvent: AgentEvent = {
          type: "agent.completed",
          timestamp: new Date().toISOString(),
          runId,
          status: result.status,
        };
        eventHandlers.forEach(h => h(completeEvent));

        return result;
      } catch (err) {
        completed = true;
        result = {
          runId,
          status: "failed",
          error: err instanceof Error ? err.message : String(err),
          usage: { totalSteps: 0 },
        };

        // Emit agent.error event
        const errorEvent: AgentEvent = {
          type: "agent.error",
          timestamp: new Date().toISOString(),
          runId,
          error: result.error ?? "Unknown error",
          ...(err instanceof KernelError ? { code: err.code } : {}),
        };
        eventHandlers.forEach(h => h(errorEvent));

        throw err;
      } finally {
        this.stateMachine.exitRun(runId);
        this.runSessionStates.delete(runId);
        this.compactionRequests.delete(runId);
      }
    })();

    return {
      runId,
      completed: runPromise,
      cancel() {
        cancelled = true;
        abortController.abort();
      },
      get isCancelled() { return cancelled; },
      get isCompleted() { return completed; },
      get isRunning() { return !completed && !cancelled; },
      events() {
        return (async function* () {
          // Yield events as they occur
          const queue: AgentEvent[] = [];
          const handler = (event: AgentEvent) => queue.push(event);
          eventHandlers.add(handler);
          
          try {
            while (!completed) {
              if (queue.length > 0) {
                yield queue.shift()!;
              } else {
                await new Promise(r => setTimeout(r, 10));
              }
            }
            // Yield remaining events
            while (queue.length > 0) {
              yield queue.shift()!;
            }
          } finally {
            eventHandlers.delete(handler);
          }
        })();
      },
      onEvent(handler: (event: AgentEvent) => void) {
        eventHandlers.add(handler);
        return () => { eventHandlers.delete(handler); };
      },
    };
  }

  /**
   * Start a new agent run and stream events as an async iterable.
   * Returns the run ID and an async iterable of run events.
   */
  streamRun(
    prompt: string,
    ctx: RequestContext,
    sessionId?: string,
    userContentParts?: readonly MessageContentPart[],
    agentOverride?: AgentConfig,
  ): { runId: RunId; events: AsyncIterable<KnownRunEvent> } {
    const handle = this.run(prompt, ctx, sessionId, userContentParts, agentOverride);
    const eventBus = this.eventBus;
    const events = eventBus ? streamRunEvents(eventBus, handle.runId, handle.completed) : (async function* () {})();

    return {
      runId: handle.runId,
      events,
    };
  }

  private getRunSession(runId: RunId): SessionRuntimeState | undefined {
    return this.runSessionStates.get(runId) ?? this.sessionState;
  }

  /** Resolve the context of the most recently started run, if one is active. */
  private activeRunContext(): RunContext | undefined {
    const runId = this.stateMachine.runIdStack.at(-1);
    return runId ? this.runContexts.get(runId) : undefined;
  }

  /** Run multiple sub-agents concurrently. Returns combined output. */
  async runAgentsParallel(
    tasks: Array<{ agentId: AgentId; prompt: string }>,
    ctx: RequestContext,
    sessionId?: string,
    parentRunId?: RunId,
    signal?: AbortSignal,
    execution?: SubAgentExecutionOptions,
  ): Promise<string> {
    if (!this.agentRegistry) throw new KernelError("internal_error", "No agent registry configured");
    return runSubAgentsParallel(this.subAgentDeps, tasks, ctx, sessionId, parentRunId, signal, execution);
  }

  /** Start a run with error-safe wrapper — returns `{ ok, value }` or `{ ok: false, error }`. */
  runSafe(prompt: string, ctx: RequestContext, sessionId?: string, userContentParts?: readonly MessageContentPart[]) {
    try {
      const handle = this.run(prompt, ctx, sessionId, userContentParts);
      const safeCompleted = handle.completed.then(
        (v) => v,
        (err: unknown) => { throw err instanceof KernelError ? err : new KernelError("internal_error", err instanceof Error ? err.message : String(err), err instanceof Error ? err : undefined); },
      );
      return { ok: true as const, value: { ...handle, completed: safeCompleted } };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof KernelError ? err : new KernelError("internal_error", err instanceof Error ? err.message : String(err)),
      };
    }
  }

  /** Get the tool saga for inspecting completed tool calls and triggering rollbacks. */
  getSaga(runId?: RunId): ToolSaga {
    if (runId) {
      const runSaga = this.runSagas.get(runId);
      if (runSaga) return runSaga;
    }
    return this.saga;
  }

  /** Get the circuit breaker for inspecting trip state and threshold. */
  getCircuitBreaker(): CircuitBreaker {
    return this.circuitBreaker;
  }

  /**
   * P7.1: effective context budget for this kernel. Returns the normalized
   * budget (defaults filled) or {@link DEFAULT_CONTEXT_BUDGET} when none was
   * configured — callers (agent-as-tool factories, app wiring) can read
   * `maxSubagentOutputChars` etc. instead of hardcoding 4096/500/128_000.
   */
  getContextBudget(): import("../context/context-budget.js").ContextBudget {
    return this.contextBudget ?? DEFAULT_CONTEXT_BUDGET;
  }

  /** Get the model caller for testing prompts against providers. */
  getModelCaller(): ModelCaller {
    return this.modelCaller;
  }

  /**
   * Hot-reload runtime-tunable settings without rebuilding the kernel.
   * Updates the default model, generation limits, permission rules and
   * risk overrides. New runs pick up the values immediately.
   *
   * Supports both nested format (`permissions: { ... }`) and legacy flat format
   * (`globalPermissionRules: ...`, `permissionRiskDefaults: ...`).
   */
  reconfigure(partial: Partial<Pick<AgentKernelConfig,
    "model" | "maxTokens" | "maxSteps" | "stepTimeout" | "thinkingBudget" | "thinkingPrompt" |
    "compactionThreshold" | "permissions" | "maxRetries" | "retryBackoffMs" | "maxRetryBackoffMs"
  >> & Record<string, unknown>): void {
    const normalized = normalizeConfig(partial as Record<string, unknown>);
    if (normalized.model) {
      this.modelCaller.setDefaultModel(normalized.model);
    }
    if (normalized.maxTokens !== undefined) {
      this.maxTokens = normalized.maxTokens;
      this.modelCaller.setRuntimeOptions({ maxTokens: normalized.maxTokens });
    }
    if (normalized.maxSteps !== undefined) {
      this.maxSteps = normalized.maxSteps;
    }
    if (normalized.stepTimeout !== undefined) {
      this.stepTimeout = normalized.stepTimeout;
    }
    if (normalized.thinkingBudget !== undefined) {
      this.thinkingBudget = normalized.thinkingBudget;
      this.modelCaller.setRuntimeOptions({ thinkingBudget: normalized.thinkingBudget });
    }
    if (normalized.thinkingPrompt !== undefined) {
      this.modelCaller.setRuntimeOptions({ thinkingPrompt: normalized.thinkingPrompt });
    }
    if (normalized.compactionThreshold !== undefined) {
    // P6.6: resolve the default ONCE here so the run loop never needs a
    // silent `?? 0.75` fallback — the unit is ratio (0-1) end-to-end.
    this.compactionThreshold = normalized.compactionThreshold ?? DEFAULT_COMPACTION_THRESHOLD;
    }
    if (normalized.maxRetries !== undefined || normalized.retryBackoffMs !== undefined || normalized.maxRetryBackoffMs !== undefined) {
      this.circuitBreaker = new CircuitBreaker({
        maxRetries: normalized.maxRetries ?? this.circuitBreaker.getOptions().maxRetries,
        backoffMs: normalized.retryBackoffMs ?? this.circuitBreaker.getOptions().backoffMs,
        maxBackoffMs: normalized.maxRetryBackoffMs ?? this.circuitBreaker.getOptions().maxBackoffMs,
      });
    }
    if (normalized.permissions?.globalPermissionRules) {
      this.permissionGate.setGlobalRules(normalized.permissions.globalPermissionRules);
    }
    if (normalized.permissions?.permissionRiskDefaults) {
      this.permissionGate.setRiskOverrides(normalized.permissions.permissionRiskDefaults as Partial<Record<string, ApprovalDecision>>);
    }
    if (normalized.permissions?.topLevelPermissionRules) {
      this.permissionGate.setTopLevelRules(normalized.permissions.topLevelPermissionRules);
    }
    if (normalized.permissions?.permissionMode !== undefined) {
      // G5: mode changes which tools survive checkTool → invalidate snapshot.
      this.setPermissionMode(normalized.permissions.permissionMode);
    }
    if (normalized.permissions?.permissionClassifier !== undefined) {
      this.setPermissionClassifier(normalized.permissions.permissionClassifier);
    }
    if (normalized.permissions?.bareDenyHidesTool !== undefined) {
      this.bareDenyHidesTool = normalized.permissions.bareDenyHidesTool;
    }
    if (normalized.permissions?.hideFromModel !== undefined) {
      this.hideFromModel = normalized.permissions.hideFromModel;
    }
    this.cachedTools = null;
  }

  /** Get the permission gate for evaluating permission rules. */
  getPermissionGate(): PermissionGate {
    return this.permissionGate;
  }

  /** Current state of a run (pending/running/completed/failed/cancelled). */
  getRunState(runId: RunId): RunState | undefined {
    return this.stateMachine.getState(runId);
  }

  /** Subscribe to run state transitions. Returns unsubscribe function. */
  onRunStateChange(listener: (runId: RunId, state: RunState) => void): () => void {
    return this.stateMachine.onStateChange(listener);
  }

  /**
   * Send a user input string to a waiting run (e.g., approval response).
   *
   * Returns `false` when the run is no longer live, so callers can fall back
   * (e.g. start a fresh run) instead of dropping the text into a finished run.
   */
  sendInput(runId: RunId, text: string): boolean {
    const state = this.stateMachine.getState(runId);
    if (
      state === undefined ||
      !this.stateMachine.isActiveRun(runId) ||
      this.stateMachine.isAborted(runId) ||
      state === "completed" ||
      state === "failed" ||
      state === "cancelled"
    ) {
      return false;
    }
    this.stateMachine.sendInput(runId, text);
    this.queuePendingEntry(runId, text);
    return true;
  }

  /** Queue an input into the runtime queue and (when a session is attached) start persisting it. */
  private queuePendingEntry(runId: RunId, text: string): void {
    const sessionId = this.runSessionIds.get(runId);
    const list = this.runPendingEntries.get(runId) ?? [];
    let persisted: PendingInputEntry["persisted"];
    if (this.sessionStore && sessionId) {
      persisted = this.persistPendingInput(sessionId, text);
    }
    list.push({ text, ...(persisted !== undefined ? { persisted } : {}) });
    this.runPendingEntries.set(runId, list);
  }

  /** Serialize per-session writes so sequential admissions get sequential seqs (RV-21). */
  private persistPendingInput(sessionId: string, text: string): Promise<{ sessionId: string; messageId: string; admittedSeq: number }> {
    const prev = this.inputWriteChains.get(sessionId) ?? Promise.resolve();
    const write = prev.catch(() => {}).then(async () => {
      let next = this.nextAdmittedSeq.get(sessionId);
      if (next === undefined) {
        next = (await this.maxAdmittedSeq(sessionId)) + 1;
      }
      const admittedSeq = next;
      this.nextAdmittedSeq.set(sessionId, admittedSeq + 1);
      const msg = await this.sessionStore!.addMessage(sessionId, "user", text, undefined, undefined, undefined, undefined, admittedSeq);
      return { sessionId, messageId: msg.id, admittedSeq };
    });
    this.inputWriteChains.set(sessionId, write);
    return write;
  }

  private async maxAdmittedSeq(sessionId: string): Promise<number> {
    if (typeof this.sessionStore?.listMessages !== "function") return 0;
    const messages = await this.sessionStore.listMessages(sessionId);
    let max = 0;
    for (const m of messages) {
      if (typeof m.admittedSeq === "number" && m.admittedSeq > max) max = m.admittedSeq;
    }
    return max;
  }

  /**
   * Re-queue inputs admitted but not yet promoted (e.g. from a previous process
   * that crashed mid-run) in admission order, exactly once (RV-21).
   */
  private async hydratePendingInputs(runId: RunId, sessionId: string | undefined): Promise<void> {
    if (!this.sessionStore || !sessionId) return;
    if (typeof this.sessionStore.listMessages !== "function") return;
    const messages = await this.sessionStore.listMessages(sessionId);
    let max = 0;
    // Seed the allocator from the max admittedSeq across ALL history so live
    // inputs continue past persisted seqs even when nothing is pending.
    for (const m of messages) {
      if (typeof m.admittedSeq === "number" && m.admittedSeq > max) max = m.admittedSeq;
    }
    const pending = messages
      .filter((m) => typeof m.admittedSeq === "number" && (m.promotedSeq === undefined || (m.promotedSeq as number) < (m.admittedSeq as number)))
      .sort((a, b) => (a.admittedSeq ?? 0) - (b.admittedSeq ?? 0));
    const list = this.runPendingEntries.get(runId) ?? [];
    for (const m of pending) {
      this.stateMachine.sendInput(runId, m.content);
      list.push({ text: m.content, persisted: Promise.resolve({ sessionId, messageId: m.id, admittedSeq: m.admittedSeq as number }) });
    }
    if (pending.length > 0 || list.length > 0) {
      this.runPendingEntries.set(runId, list);
    }
    // Never regress the allocator under parallel restarts / in-flight writes.
    this.nextAdmittedSeq.set(sessionId, Math.max(max + 1, this.nextAdmittedSeq.get(sessionId) ?? 0));
  }

  /** Mark the given drained inputs as promoted (best-effort, at-least-once on crash). */
  private async markInputsPromoted(runId: RunId, texts: string[]): Promise<void> {
    const entries = this.runPendingEntries.get(runId);
    if (!entries || entries.length === 0) return;
    const taken = entries.splice(0, texts.length);
    if (this.sessionStore?.updateMessage) {
      for (const entry of taken) {
        if (!entry.persisted) continue;
        try {
          const p = await entry.persisted;
          await this.sessionStore.updateMessage(p.sessionId, p.messageId, { promotedSeq: p.admittedSeq });
        } catch {
          // Best-effort: leave un-promoted so a later restart re-delivers at-least-once.
        }
      }
    }
  }

  /** Abort all currently running sessions. */
  cancelCurrentRun(): void {
    this.stateMachine.cancelAll();
  }

  /** Register a lifecycle resource for graceful shutdown. */
  registerLifecycleResource(resource: LifecycleResource): void {
    this.lifecycleManager.register(resource);
  }

  /** Unregister a lifecycle resource. */
  unregisterLifecycleResource(id: string): void {
    this.lifecycleManager.unregister(id);
  }

  /** Gracefully shut down all registered lifecycle resources. */
  async shutdown(): Promise<{ success: string[]; failed: { id: string; error: unknown }[] }> {
    this.cancelCurrentRun();
    return this.lifecycleManager.shutdown();
  }

  private async runLoop(
    prompt: string, runId: RunId, ctx: RequestContext, runAbort: AbortController,
    sessionId?: string, userContentParts?: readonly { type: string; text?: string; image?: string; mimeType?: string }[],
    agentOverride?: AgentConfig,
    runSaga?: ToolSaga,
    resume?: boolean,
    systemPrompt?: string,
    carryTokens?: { readonly inputTokens: number; readonly outputTokens: number },
  ): Promise<RunLoopResult> {
    const runModel = this.modelCaller.getActiveModel(runId);
    const runSessionState = this.getRunSession(runId);
    const currentAgent = agentOverride ?? this.currentAgent;

    let judgeModel: ModelProvider | undefined;
    const evaluatorId = this.termination?.evaluatorAgent;
    if (evaluatorId && this.agentRegistry) {
      const evaluator = await this.agentRegistry.get(evaluatorId as AgentId);
      if (evaluator) judgeModel = this.modelCaller.resolveAgentModel(evaluator as { profile: { model?: string } });
    }

    const runSagaInstance = runSaga ?? new ToolSaga();
    // Per-run context — the active agent, sub-agent depth/chain, saga, tool
    // cache and resource selection all live here so parallel runs never clobber
    // each other's state.
    const runContext = createRunContext(runId, currentAgent, runSagaInstance);
    const runSelection = ctx.overrides?.selection;
    if (runSelection) runContext.selection = runSelection;
    this.runContexts.set(runId, runContext);
    // Point the run's recorder at this run's saga so that
    // record()/registerCompensation()/rollbackStep() operate on the same instance.
    this.runSagas.set(runId, runSagaInstance);

    // Per-run circuit breaker — parallel runs must not share breaker state, so
    // each run retries/trips independently. The instance breaker stays as the
    // default config (exposed via getCircuitBreaker()) for new runs.
    const runCircuitBreaker = new CircuitBreaker(this.circuitBreaker.getOptions());

    // Per-run workspace root: ctx.overrides.workspaceRoot takes precedence over kernel config
    const resolvedWorkspaceRoot = ctx.overrides?.workspaceRoot ?? this.workspaceRoot;

    const orchestratorDeps: RunLoopDeps = {
      modelCaller: this.modelCaller,
      permissionGate: this.permissionGate,
      stepExecutor: this.stepExecutor,
      saga: runSagaInstance,
      store: this.store,
      circuitBreaker: runCircuitBreaker,
      stateMachine: this.stateMachine,
      ...(this.pluginManager ? { pluginManager: this.pluginManager } : {}),
      ...(this.systemContext ? { systemContext: this.systemContext } : {}),
      ...(this.compactor ? { compactor: this.compactor } : {}),
      ...(this.sessionStore ? { sessionStore: this.sessionStore } : {}),
      ...(this.sessionTitleGenerator ? { sessionTitleGenerator: this.sessionTitleGenerator } : {}),
      maxSteps: this.maxSteps,
      maxTokens: this.maxTokens,
      thinkingBudget: this.thinkingBudget,
      stepTimeout: this.stepTimeout,
      // Field stays `number | undefined` for the updateConfig path; the
      // constructor resolves the default, so this spread always fires.
      ...(this.compactionThreshold !== undefined ? { compactionThreshold: this.compactionThreshold } : {}),
      consumeForceCompaction: (id) => {
        const requested = this.compactionRequests.get(id);
        if (requested === undefined) return false;
        this.compactionRequests.delete(id);
        return requested;
      },
      ...(this.termination ? { termination: this.termination } : {}),
      ...(judgeModel ? { judgeModel } : {}),
      ...(currentAgent ? { currentAgent } : {}),
      ...(this.inputGuardrails.length > 0 ? { inputGuardrails: this.inputGuardrails } : {}),
      ...(this.outputGuardrails.length > 0 ? { outputGuardrails: this.outputGuardrails } : {}),
      ...(this.outputType !== 'text' ? { outputType: this.outputType } : {}),
      ...(resolvedWorkspaceRoot !== undefined ? { workspaceRoot: resolvedWorkspaceRoot } : {}),
      ...(this.modelRegistry ? { modelRegistry: this.modelRegistry } : {}),
      ...(this.modelRouting?.failoverModels?.length
        ? { failoverModels: this.modelRouting.failoverModels }
        : {}),
      ...(this.contextBudget ? { contextBudget: this.contextBudget } : {}),
      // Phase 7 group 2 — reset_tool_choice: run-loop downgrades configured
      // toolChoice 'required' → 'auto' after tools ran this run.
      ...(this.toolChoice !== undefined ? { toolChoice: this.toolChoice } : {}),
      resetToolChoice: this.resetToolChoice,
      ...(this.tracing ? { tracing: this.tracing } : {}),
      addSessionMessage: (sid, role, content, extra?: Record<string, unknown>) => this.addSessionMessage(sid, role, content, extra as SessionMessageExtra | undefined),
      beforeRun: async () => {
        // S3: a CHILD run (explicit ctx.parentRunId) shares its parent's
        // session — skip input hydration. Positional at(-2) misclassified
        // concurrent top-level siblings as children.
        if (ctx.parentRunId) return;
        await this.hydratePendingInputs(runId, sessionId);
      },
      onInputsDrained: (rid, texts) => this.markInputsPromoted(rid, texts),
    };

    try {
      const result = await executeRunLoop(orchestratorDeps, {
        prompt, runId, ctx, runAbort,
        ...(sessionId !== undefined ? { sessionId } : {}),
        ...(userContentParts !== undefined ? { userContentParts } : {}),
        ...(resume !== undefined ? { resume } : {}),
        ...(systemPrompt !== undefined ? { systemPrompt } : {}),
        ...(carryTokens !== undefined ? { carryTokens } : {}),
        runModel,
        ...(runSessionState !== undefined ? { runSessionState } : {}),
        addSessionMessage: (sid, role, content, extra?: Record<string, unknown>) => this.addSessionMessage(sid, role, content, extra as SessionMessageExtra | undefined),
        emitEvent: (event, persist) => this.emitEvent(event as unknown as Omit<KnownRunEvent, "sequence">, persist),
        setState: (rid, state) => this.stateMachine.setState(rid, state as RunState),
        emitCompleted: (event, sid, rid, totalIn, totalOut, status) =>
          this.emitCompleted(event, sid, rid, totalIn, totalOut, status),
        emitFail: (rid, c, reason, steps, sid, totalIn, totalOut, dur, cancelled) =>
          this.emitFail(rid, c, reason, steps, sid, totalIn, totalOut, dur, cancelled),
      });

      // Handle handoff — validate the swap, then continue the run with the
      // target agent. The run-loop suppressed its terminal emission for the
      // handoff (P2.1), so EVERY exit below must either recurse into the
      // continuation or terminate the run itself.
      if (result.handoff) {
        const guard = await this.validateHandoff(runId, result.handoff, result.totalSteps);

        if (guard.rejection !== undefined) {
          // Rejected swap — this IS the run's terminal outcome (the loop's
          // own run.completed emission was suppressed at the handoff return).
          const error = guard.rejection;
          getLogger().warn(`[kernel] ${error}`);
          await runSagaInstance.rollbackAll();
          runSagaInstance.clear();
          await this.emitFail(runId, ctx, error, result.totalSteps, sessionId,
            result.totalInputTokens ?? 0, result.totalOutputTokens ?? 0);
          this.stateMachine.setState(runId, "failed");
          const rs = this.getRunSession(runId);
          if (rs) rs.isRunning = false;
          // The run-loop skipped cleanup at the handoff boundary — do it here.
          this.stateMachine.cleanupRun(runId, sessionId);
          return {
            totalSteps: result.totalSteps,
            status: "failed" as const,
            error,
            ...(result.totalInputTokens !== undefined ? { totalInputTokens: result.totalInputTokens } : {}),
            ...(result.totalOutputTokens !== undefined ? { totalOutputTokens: result.totalOutputTokens } : {}),
            ...(result.durationMs !== undefined ? { durationMs: result.durationMs } : {}),
          };
        }

        const { targetAgent, fromAgentId } = guard;

        // Guard passed — announce the swap (only now is the handoff real).
        const handoffAllowlist = targetAgent.permissions?.allowedTools ?? targetAgent.capabilities?.tools;
        const handoffDenied = targetAgent.permissions?.deniedTools;
        await this.emitEvent({
          id: crypto.randomUUID(), runId, type: "agent.handoff",
          occurredAt: new Date().toISOString(), traceId: ctx.traceId,
          data: {
            fromAgentId,
            toAgentId: result.handoff.targetAgentId,
            reason: result.handoff.reason,
            ...(result.handoff.summary !== undefined ? { summary: result.handoff.summary } : {}),
            // P1.1: handoff shares the run transcript and keeps the target's
            // tool ceiling, so persist it as the handoff execution contract.
            subAgent: {
              mode: "handoff" as const,
              parentAgentId: fromAgentId,
              ...(handoffAllowlist ? { allowlist: [...handoffAllowlist] } : {}),
              ...(handoffDenied && handoffDenied.length > 0 ? { deniedTools: [...handoffDenied] } : {}),
              budget: {
                ...(targetAgent.permissions?.maxSteps !== undefined ? { maxSteps: targetAgent.permissions.maxSteps } : {}),
                ...(targetAgent.permissions?.maxTokens !== undefined ? { maxTokens: targetAgent.permissions.maxTokens } : {}),
                maxDepth: this.maxSubAgentDepth,
              },
              transcript: "shared" as const,
            },
          },
        }, true);

        // P5.5: the step executor resolves the per-run agent via
        // agentForRun(runId) → runContexts (set above), so its shared
        // currentAgent fallback needs no swap here — the handoff is fully
        // expressed by rc.agent for this run only.
        const rc = this.runContexts.get(runId);
        if (rc) {
          rc.agent = targetAgent;
          rc.depth++;
        }

        // Rebuild system prompt for new agent
        const newSystemPrompt = this.buildSystemPrompt(targetAgent);

        // Resolve model for new agent
        this.modelCaller.resolveAgentModel(targetAgent as { profile: { model?: string } }, runId);

        // Continue the run with the new agent. `resume: true` re-enters the
        // loop WITHOUT re-emitting run.started or re-persisting a user turn —
        // the handoff continuation replays the pre-handoff transcript from
        // runSessionState and appends the handoff summary as the latest user
        // message (one logical run, one run.started for the consumer).
        // NOTE: `await` is load-bearing — without it this invocation's
        // `finally` (which drops runContexts/handoffTrackers for runId) would
        // run as soon as the recursion PROMISE is returned, wiping the state
        // the continuation still needs (rc.agent, cycle tracker).
        // Carry this leg's usage into the continuation so the logical run's
        // totals and final run.completed stay cumulative across handoffs.
        return await this.runLoop(
          result.handoff.summary ?? prompt, runId, ctx, runAbort,
          sessionId, userContentParts, targetAgent, runSaga, true, newSystemPrompt,
          {
            inputTokens: result.totalInputTokens ?? 0,
            outputTokens: result.totalOutputTokens ?? 0,
          },
        );
      }

      return result;
    } finally {
      // Drop this run's context and saga — parallel runs each own their own.
      this.runContexts.delete(runId);
      this.runSagas.delete(runId);
      this.runSessionIds.delete(runId);
      this.runPendingEntries.delete(runId);
      this.handoffTrackers.delete(runId);
    }
  }

  private emitCompleted(event: { id: string; runId: RunId; type: string; occurredAt: string; traceId: string; data: Record<string, unknown> }, sid: string | undefined, rid: RunId, totalIn: number, totalOut: number, status: string): Promise<void> {
    return sessionEmitCompleted(this.sessionDeps, event as unknown as Omit<KnownRunEvent, "sequence">, sid, rid, totalIn, totalOut, status);
  }

  private emitFail(rid: RunId, c: RequestContext, reason: string, steps: number, sid?: string, totalIn = 0, totalOut = 0, dur?: number, cancelled = false): Promise<void> {
    return sessionEmitFail(this.sessionDeps, rid, c, reason, steps, sid, totalIn, totalOut, dur, cancelled);
  }

  /**
   * Validate a detected handoff before the swap actually happens.
   *
   * Guards, in order:
   * 1. an agent registry must be configured,
   * 2. the target agent must exist,
   * 3. an agent cannot hand off to itself,
   * 4. no cycle and no more than `maxSubAgentDepth` handoffs per run
   *    (tracked by the per-run {@link HandoffTracker}).
   *
   * Returns either the validated target (plus the initiating agent id used
   * for the `agent.handoff` event) or the rejection reason — the caller must
   * fail the run on rejection because the run-loop suppressed its terminal
   * emission for this handoff.
   */
  private async validateHandoff(
    runId: RunId,
    handoff: NonNullable<RunLoopResult["handoff"]>,
    totalSteps: number,
  ): Promise<
    { targetAgent: AgentConfig; fromAgentId: string; rejection?: undefined }
    | { targetAgent?: undefined; fromAgentId?: undefined; rejection: string }
  > {
    const targetAgentId = handoff.targetAgentId as AgentId;
    const rc = this.runContexts.get(runId);
    const fromAgentId = rc?.agent?.id ?? this.currentAgent?.id ?? "default";

    if (!this.agentRegistry) {
      return { rejection: `Handoff rejected: no agent registry configured (target "${targetAgentId}")` };
    }
    const targetAgent = await this.agentRegistry.get(targetAgentId);
    if (!targetAgent) {
      return { rejection: `Handoff target agent "${targetAgentId}" not found` };
    }
    if (fromAgentId === handoff.targetAgentId) {
      return { rejection: `Handoff rejected: agent "${targetAgentId}" cannot hand off to itself` };
    }

    let tracker = this.handoffTrackers.get(runId);
    if (!tracker) {
      tracker = new HandoffTracker(this.maxSubAgentDepth);
      this.handoffTrackers.set(runId, tracker);
    }
    const allowed = tracker.record({
      timestamp: Date.now(),
      fromAgentId: fromAgentId as AgentId,
      toAgentId: targetAgentId,
      reason: handoff.reason,
      step: totalSteps,
    });
    if (!allowed) {
      return {
        rejection: `Handoff rejected: cycle detected or max handoff depth (${this.maxSubAgentDepth}) exceeded (target "${targetAgentId}")`,
      };
    }
    return { targetAgent, fromAgentId };
  }

}

/**
 * Stream the events of a single run from the event bus, filtered by run ID.
 * Subscribes eagerly so no event published before the first `next()` is missed.
 * Terminates when the run completes (or fails).
 */
function streamRunEvents(
  eventBus: EventBus,
  runId: RunId,
  completed: Promise<unknown>,
): AsyncIterable<KnownRunEvent> {
  const queue: KnownRunEvent[] = [];
  let notify: (() => void) | null = null;
  let done = false;

  const wake = () => {
    const r = notify;
    notify = null;
    if (r) r();
  };

  const unsubscribe = eventBus.subscribeAll((event) => {
    if (event.aggregateId !== runId) return;
    queue.push(event as unknown as KnownRunEvent);
    wake();
  });
  completed.then(wake, wake);

  return {
    [Symbol.asyncIterator]() {
      const self = this;
      return {
        async next() {
          while (!done) {
            if (queue.length > 0) {
              return { done: false, value: queue.shift()! };
            }
            const stopped = await Promise.race([
              new Promise<boolean>((resolve) => { notify = () => resolve(false); }),
              completed.then(() => true, () => true),
            ]);
            if (stopped) done = true;
          }
          unsubscribe();
          // Drain any events that arrived after the run completed
          if (queue.length > 0) {
            return { done: false, value: queue.shift()! };
          }
          return { done: true, value: undefined };
        },
        return() {
          unsubscribe();
          return Promise.resolve({ done: true, value: undefined });
        },
        [Symbol.asyncIterator]() {
          return self;
        },
      };
    },
  };
}
