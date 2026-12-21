import type { RunId, RequestId, AgentConfig, PermissionRequest, ApprovalReply, AgentRule, RunEvent } from "@vinhnt-sdk/schema";
import type { ToolRisk, PermissionReply } from "@vinhnt-sdk/tools";
import type { StepExecutorPluginHooks } from "./hooks.js";
import type { ApprovalStore, PermissionRule, PermissionMode, PermissionClassifier, PermissionClassification, ModeEffect, ModeEffectSource } from "@vinhnt-sdk/permission";
import type { RunEventStore } from "@vinhnt-sdk/session";
import type { EventBus } from "@vinhnt-sdk/event";
import { wildcardMatch } from "@vinhnt-sdk/schema";
import { evaluatePermission, checkRiskAllowed, buildPermissionRules, applyPermissionMode, createRiskPermissionClassifier } from "@vinhnt-sdk/permission";
import { commandPattern } from "@vinhnt-sdk/tools";
import { PermissionRequested, PermissionReplied } from "@vinhnt-sdk/event";

/** Result of an approval check: allow, deny, or needs approval. */
export type ApprovalDecision = "allow" | "deny" | "approval_required";

/** A user-approved allow/deny rule for a tool call pattern. */
export interface DynamicRule {
  toolName: string;
  pattern: string;
  decision: "allow" | "deny";
}

/** Outcome of {@link PermissionGate.checkTool}. */
export interface PermissionCheckResult {
  allowed: boolean;
  reason?: string;
  needsApproval?: boolean;
  /**
   * Set on needsApproval results (G5): whether the ask came from an explicit
   * `rules` decision or the `risk` floor. The `auto` classifier only ever
   * auto-approves risk-floor asks — explicit rule asks always prompt.
   */
  source?: ModeEffectSource;
}

/** Optional ask options for non-standard permission keys (e.g. doom_loop). */
export interface AskForToolOptions {
  /**
   * Bypass auto-approval and always surface the ask (P1-3 doom_loop).
   * Default: false — auto-approval short-circuits to `"once"`.
   */
  readonly forceAsk?: boolean;
  /** Permission key reported to hooks/events. Default: `tool.<name>`. */
  readonly permissionKey?: string;
  /**
   * G5: risk of the tool, passed to the `auto` classifier.
   * Missing risk makes the default classifier fail closed to the dialog.
   */
  readonly risk?: string | undefined;
  /** G5: tool args handed to the `auto` classifier (semantic classification). */
  readonly args?: Record<string, unknown> | undefined;
  /**
   * G5: origin of the ask (`checkTool` result source). The classifier only
   * runs for `"risk"` asks — absent/`"rules"` asks always open the dialog.
   */
  readonly source?: ModeEffectSource | undefined;
  /**
   * Observes the resolved user reply (decision + optional reason). Lets callers
   * that keep a decision-only return type still read the user's feedback
   * (e.g. the reason a call was rejected). Not called for auto-approvals.
   */
  readonly onReply?: ((reply: PermissionReply, reason?: string) => void) | undefined;
}

/** Dependencies required by {@link PermissionGate}. */
export interface PermissionGateDeps {
  readonly store: RunEventStore;
  readonly eventBus?: EventBus;
  readonly pluginManager: StepExecutorPluginHooks | undefined;
  readonly approvalStore: ApprovalStore | undefined;
  readonly autoApprovalEnabled?: boolean | undefined;
  /**
   * Hard timeout (ms) for a single approval wait. Defaults to 120_000 (2 min).
   * Kept well below the agent stale-run threshold (5 min) so an unanswered
   * dialog fails the tool long before trajectory marks the run as zombie.
   */
  readonly approvalTimeoutMs?: number | undefined;
  /**
   * Safety valve: max approval dialogs opened per run before further asks are
   * auto-rejected. Defaults to 20 — pathological ask loops (e.g. model
   * re-requesting variants after timeouts) must not run unbounded.
   */
  readonly maxApprovalAsksPerRun?: number | undefined;
  /**
   * G5: Claude-style approval mode (`default`/`acceptEdits`/`plan`/`bypass`/
   * `auto` + legacy aliases). Undefined = no mode overlay (legacy behavior).
   */
  readonly permissionMode?: PermissionMode | undefined;
  /**
   * G5: classifier consulted by `auto` mode for risk-floor asks. Defaults to
   * {@link createRiskPermissionClassifier} (pure, fail-closed).
   */
  readonly permissionClassifier?: PermissionClassifier | undefined;
}

const RISK_DECISIONS: Record<ToolRisk, ApprovalDecision> = {
  read: "allow",
  write: "approval_required",
  destructive: "deny",
  external: "approval_required",
};

function extractContextPattern(toolName: string, args?: Record<string, unknown>): string {
  if (!args || typeof args !== "object") return "*";
  if (toolName === "execute_command" || toolName === "bash") {
    const cmd = args.command;
    if (typeof cmd === "string" && cmd.trim()) return commandPattern(cmd);
  }
  const path = args.filePath ?? args.path;
  if (typeof path === "string" && path.trim()) return path;
  return "*";
}

/** Split a `Tool(glob)` permission-pattern string into its parts. Returns null if malformed. */
function parseToolPattern(expr: string): { toolName: string; pattern: string } | null {
  const m = /^\s*([A-Za-z0-9_.-]+)\s*\(\s*(.*?)\s*\)\s*$/.exec(expr);
  if (!m) {
    const bare = expr.trim();
    if (!bare) return null;
    return { toolName: bare, pattern: "*" };
  }
  return { toolName: m[1]!, pattern: m[2] || "*" };
}

/** Enforces 4-phase permission gating: global rules, agent perms, dynamic rules, risk defaults. */
export class PermissionGate {
  private globalPermissionRules?: AgentRule[];
  private dynamicRules: DynamicRule[] = [];
  private riskOverrides?: Partial<Record<ToolRisk, ApprovalDecision>>;
  private topLevelRules: { toolName: string; pattern: string; decision: "allow" | "deny" | "ask" }[] = [];
  private autoApproval: boolean;
  /** G5: Claude-style mode overlay (undefined = legacy pipeline, no overlay). */
  private mode: PermissionMode | undefined;
  /** G5: injected classifier for `auto` mode; falls back to the risk classifier. */
  private classifier: PermissionClassifier | undefined;
  /** G5: default `auto` classifier — pure, deterministic, fail-closed. */
  private readonly fallbackClassifier = createRiskPermissionClassifier();
  /** Per-approval hard timeout — separate from agent stale threshold. */
  private readonly approvalTimeoutMs: number;
  /** Safety valve — max approval dialogs per run. */
  private readonly maxApprovalAsksPerRun: number;
  /** Ask counter per runId for the safety valve. */
  private readonly approvalAskCounts = new Map<string, number>();
  /** Tools for which the user answered doom_loop "always" (P1-3). */
  private readonly doomLoopBypass = new Set<string>();

  constructor(private readonly deps: PermissionGateDeps) {
    this.autoApproval = deps.autoApprovalEnabled ?? false;
    this.mode = deps.permissionMode;
    this.classifier = deps.permissionClassifier;
    this.approvalTimeoutMs = deps.approvalTimeoutMs ?? 120_000;
    this.maxApprovalAsksPerRun = deps.maxApprovalAsksPerRun ?? 20;
  }

  /** Toggle auto-approval at runtime (mirrors config.autoApprovalEnabled). */
  setAutoApprovalEnabled(enabled: boolean): void {
    this.autoApproval = enabled;
  }

  /** G5: set/replace the permission mode at runtime (undefined = no overlay). */
  setPermissionMode(mode: PermissionMode | undefined): void {
    this.mode = mode;
  }

  /** G5: set/replace the `auto` classifier at runtime (undefined = risk default). */
  setPermissionClassifier(classifier: PermissionClassifier | undefined): void {
    this.classifier = classifier;
  }

  /**
   * Parse and apply config-level permission rules (OpenCode-style nested `{ tool: "allow|deny|ask" }`).
   * Bare keys are stored as `tool.<name>` so they match {@link checkTool}'s
   * `tool.${name}` resource (P1-5: bare-name deny removes the tool from the snapshot).
   */
  setGlobalRules(configRules: Record<string, string | Record<string, string>>): void {
    const raw = buildPermissionRules(configRules);
    this.globalPermissionRules = raw.map((r: PermissionRule) => ({
      effect: r.effect,
      target: r.action.startsWith("tool.") ? r.action : `tool.${r.action}`,
      ...(r.resource !== "*" ? { paramPattern: r.resource } : {}),
    })) as AgentRule[];
  }

  /**
   * Apply top-level `allow`/`deny`/`ask` pattern lists (OpenCode-style
   * `"ToolName(glob)"` strings). These take precedence over risk defaults and
   * agent-level allowed/denied tool lists.
   */
  setTopLevelRules(rules: Record<"allow" | "deny" | "ask", string[]>): void {
    const parsed: { toolName: string; pattern: string; decision: "allow" | "deny" | "ask" }[] = [];
    for (const decision of ["allow", "deny", "ask"] as const) {
      for (const expr of rules[decision] ?? []) {
        if (typeof expr !== "string") continue;
        const parts = parseToolPattern(expr);
        if (parts) parsed.push({ ...parts, decision });
      }
    }
    this.topLevelRules = parsed;
  }

  /** Register a user-approved dynamic rule (last-match-wins over risk defaults). */
  addDynamicRule(rule: DynamicRule): void {
    this.dynamicRules.push(rule);
  }

  /** True when the user answered doom_loop "always" for this tool (P1-3). */
  isDoomLoopBypassed(toolName: string): boolean {
    return this.doomLoopBypass.has(toolName);
  }

  /** Persist a doom_loop "always" bypass for this tool (P1-3). */
  addDoomLoopBypass(toolName: string): void {
    this.doomLoopBypass.add(toolName);
  }

  /** Override risk-level defaults (read→allow, write→approval, destructive→deny). */
  setRiskOverrides(overrides?: Partial<Record<ToolRisk, ApprovalDecision>>): void {
    if (overrides !== undefined) this.riskOverrides = overrides;
  }

  /**
   * Map a final effect to the check result, applying the G5 mode overlay
   * first. With no mode configured the overlay passes through — behavior is
   * byte-identical to the legacy pipeline.
   */
  private decide(
    effect: ModeEffect,
    source: ModeEffectSource,
    name: string,
    risk: string,
    reason?: string,
  ): PermissionCheckResult {
    let finalEffect = effect;
    let finalReason = reason;
    if (this.mode !== undefined) {
      const decision = applyPermissionMode({ mode: this.mode, effect, source, toolName: name, risk });
      finalEffect = decision.effect;
      if (decision.overridden && decision.reason !== undefined) finalReason = decision.reason;
    }
    if (finalEffect === "allow") {
      return { allowed: true, ...(finalReason !== undefined ? { reason: finalReason } : {}) };
    }
    if (finalEffect === "ask") {
      return {
        allowed: false,
        needsApproval: true,
        source,
        ...(finalReason !== undefined ? { reason: finalReason } : {}),
      };
    }
    return { allowed: false, ...(finalReason !== undefined ? { reason: finalReason } : {}) };
  }

  /**
   * Evaluate whether a tool call is allowed.
   * 4-phase gate: global rules → agent permissions → dynamic rules → risk defaults,
   * then the G5 permission-mode overlay (applied inside {@link decide}).
   * Returns { allowed, reason, needsApproval, source }.
   */
  checkTool(name: string, risk: ToolRisk, args?: Record<string, unknown>, agent?: AgentConfig): PermissionCheckResult {
    // Phase 1: Global config-level rules (OpenCode-style nested patterns)
    if (this.globalPermissionRules && this.globalPermissionRules.length > 0) {
      const globalResult = evaluatePermission({ rules: this.globalPermissionRules }, `tool.${name}`, args);
      if (globalResult.decision === "deny") return this.decide("deny", "rules", name, risk, globalResult.reason);
      // An ask caused by the ABSENCE of a rule is not an explicit rule ask:
      // fall through to the risk default so `acceptEdits`/`auto` can shape it.
      if (globalResult.decision === "ask" && !globalResult.unmatched) {
        return this.decide("ask", "rules", name, risk, globalResult.reason);
      }
    }

    // Phase 1.5: Top-level allow/deny/ask pattern lists ("Tool(glob)")
    if (this.topLevelRules.length > 0) {
      const pattern = extractContextPattern(name, args);
      let matched: { toolName: string; pattern: string; decision: "allow" | "deny" | "ask" } | undefined;
      for (const rule of this.topLevelRules) {
        if (rule.toolName === name && wildcardMatch(rule.pattern, pattern)) {
          matched = rule; // last-match-wins
        }
      }
      if (matched) {
        if (matched.decision === "deny") return this.decide("deny", "rules", name, risk, `Tool "${name}" is denied`);
        if (matched.decision === "ask") return this.decide("ask", "rules", name, risk, `Tool "${name}" requires approval`);
        return this.decide("allow", "rules", name, risk, "Allowed by configured rule");
      }
    }

    // Phase 2: Agent-specific permissions
    const perms = agent?.permissions;
    if (perms) {
      if (perms.ruleset) {
        const result = evaluatePermission(perms.ruleset, `tool.${name}`, args);
        if (result.decision === "deny") return this.decide("deny", "rules", name, risk, result.reason);
        if (result.decision === "ask" && !result.unmatched) {
          return this.decide("ask", "rules", name, risk, result.reason);
        }
        if (perms.ruleset.allowedRisks && !checkRiskAllowed(perms.ruleset, risk)) {
          return this.decide("deny", "rules", name, risk, `Tool "${name}" has risk "${risk}" which exceeds agent's allowed risks`);
        }
        if (result.decision === "allow") return this.decide("allow", "rules", name, risk);
        // Unmatched ask → keep evaluating the agent constraints below, then
        // let the risk-based default (Phase 4) decide.
      }

      if (perms.deniedTools?.some((p) => wildcardMatch(p, name))) {
        return this.decide("deny", "rules", name, risk, `Tool "${name}" is denied for this agent`);
      }
      if (perms.allowedTools && !perms.allowedTools.some((p) => wildcardMatch(p, name))) {
        return this.decide("deny", "rules", name, risk, `Tool "${name}" is not in the allowed tools list`);
      }
      if (perms.allowedRisks && !perms.allowedRisks.includes(risk)) {
        return this.decide("deny", "rules", name, risk, `Tool "${name}" has risk "${risk}" which exceeds agent's allowed risks`);
      }
    }

    // Phase 3: Dynamic rules (last-match-wins, same as ToolPolicy)
    if (this.dynamicRules.length > 0) {
      const pattern = extractContextPattern(name, args);
      for (let i = this.dynamicRules.length - 1; i >= 0; i--) {
        const rule = this.dynamicRules[i]!;
        if (rule.toolName === name && wildcardMatch(rule.pattern, pattern)) {
          if (rule.decision === "deny") return this.decide("deny", "rules", name, risk, `Tool "${name}" denied by dynamic rule`);
          return this.decide("allow", "rules", name, risk);
        }
      }
    }

    // Phase 4: Risk-based default fallback (merged from ToolPolicy)
    // Unknown risk/decision MUST NOT fall through to allow.
    const rawDecision =
      this.riskOverrides?.[risk] ??
      RISK_DECISIONS[risk] ??
      "approval_required";
    // Apps may send "ask" (or a typo): anything that is not an explicit
    // allow/deny is an approval, never an allow (fail closed).
    const decision =
      rawDecision === "allow"
        ? "allow"
        : rawDecision === "deny"
          ? "deny"
          : "approval_required";
    if (decision === "deny") return this.decide("deny", "risk", name, risk, `Tool "${name}" (risk: ${risk}) is denied`);
    if (decision === "approval_required") return this.decide("ask", "risk", name, risk, `Tool "${name}" (risk: ${risk}) requires approval`);
    return this.decide("allow", "risk", name, risk);
  }

  /** Check whether combined token count stays within agent's maxTokens limit. */
  checkMaxTokens(inputTokens: number, outputTokens: number, agent?: AgentConfig): boolean {
    const perms = agent?.permissions;
    if (!perms?.maxTokens) return true;
    return (inputTokens + outputTokens) <= perms.maxTokens;
  }

  /** Check whether step count is within agent's maxSteps limit. */
  checkMaxSteps(step: number, agent?: AgentConfig): boolean {
    const perms = agent?.permissions;
    if (!perms?.maxSteps) return true;
    return step < perms.maxSteps;
  }

  /**
   * Ask the user to approve a tool call.
   * Routes through ApprovalStore and plugin hooks.
   * When reply is "always", `savePatterns` are persisted as allow rules so
   * future matching calls auto-approve (without opening the whole tool).
   * Returns "once", "always", or "reject".
   */
  async askForTool(
    toolName: string,
    _toolId: string,
    runId: RunId,
    _sessionId: string,
    reason: string,
    _agentId: string,
    traceId: string,
    pluginManager?: StepExecutorPluginHooks,
    savePatterns?: readonly string[],
    signal?: AbortSignal,
    options?: AskForToolOptions,
  ): Promise<PermissionReply> {
    // G5 `auto`: classify risk-floor asks before opening the dialog. Explicit
    // rule asks (and callers that did not report a source) always prompt — a
    // throwing classifier fails closed to the dialog. The legacy blanket
    // autoApproval toggle must NOT short-circuit `auto`: that made the
    // classifier unreachable and turned "auto" into a full bypass.
    if (this.mode === "auto" && !options?.forceAsk) {
      if (options?.source === "risk") {
        let classification: PermissionClassification = "ask";
        try {
          classification = await (this.classifier ?? this.fallbackClassifier).classify({
            toolName,
            risk: options?.risk,
            args: options?.args,
            source: options?.source,
          });
        } catch {
          classification = "ask";
        }
        if (classification === "allow") return "once";
      }
    } else if (this.autoApproval && !options?.forceAsk) {
      return "once";
    }

    // Safety valve: cap the number of dialogs per run — beyond the limit the
    // ask fails fast as "reject" instead of opening yet another dialog.
    const askCount = (this.approvalAskCounts.get(runId) ?? 0) + 1;
    this.approvalAskCounts.set(runId, askCount);
    if (askCount > this.maxApprovalAsksPerRun) {
      return "reject";
    }

    const permissionKey = options?.permissionKey;
    const answer = await this.askViaApprovalStore(
      toolName, runId, reason, traceId, pluginManager, signal, permissionKey,
      savePatterns, options?.source,
    );
    const reply = answer.reply;
    // Surface the user's feedback to the caller (decision-only return type).
    options?.onReply?.(reply, answer.reason);

    if (reply === "always") {
      if (permissionKey === "doom_loop") {
        this.doomLoopBypass.add(toolName);
      }
      if (savePatterns && savePatterns.length > 0) {
        for (const pattern of savePatterns) {
          if (!pattern || pattern === "*") continue;
          this.addDynamicRule({ toolName, pattern, decision: "allow" });
        }
      }
    }
    return reply;
  }

  /**
   * Persist a permission event WITH a sequence number. Bypassing sequence
   * allocation left these rows at the SQLite default 0, which corrupted
   * trajectory ordering and broke the cursor-replay invariant.
   */
  private async appendPersisted(event: Omit<RunEvent, "sequence">): Promise<void> {
    const store = this.deps.store;
    if (store.appendWithSequence) {
      await store.appendWithSequence(event as RunEvent);
      return;
    }
    const sequence = await store.getNextSequence(event.runId);
    await store.append({ ...event, sequence } as RunEvent);
  }

  private async askViaApprovalStore(
    toolName: string,
    runId: RunId,
    reason: string,
    traceId: string,
    pluginManager?: StepExecutorPluginHooks,
    signal?: AbortSignal,
    permissionKey?: string,
    scope?: readonly string[],
    source?: string,
  ): Promise<ApprovalReply> {
    const requestId = crypto.randomUUID() as RequestId;
    const permission = permissionKey ?? `tool.${toolName}`;
    const scoped = scope && scope.length > 0 ? [...scope] : undefined;
    const req: PermissionRequest = {
      id: requestId,
      runId,
      toolName,
      resource: toolName,
      reason,
      prompt: reason,
      occurredAt: new Date().toISOString(),
      ...(scoped ? { scope: scoped } : {}),
      ...(source !== undefined ? { source } : {}),
    };

    // Persist permission.requested to store (sync for tests) AND publish to bus
    await this.appendPersisted({
      id: crypto.randomUUID(), runId, type: "permission.requested",
      occurredAt: new Date().toISOString(), traceId,
      data: {
        requestId, toolName, resource: toolName, reason, prompt: reason, permission,
        ...(scoped ? { scope: scoped } : {}),
        ...(source !== undefined ? { source } : {}),
      },
    } as Omit<RunEvent, "sequence">);

    if (this.deps.eventBus) {
      this.deps.eventBus.publish(PermissionRequested, {
        requestId, toolName, resource: toolName, reason, prompt: reason, permission,
        ...(scoped ? { scope: scoped } : {}),
        ...(source !== undefined ? { source } : {}),
      }, { traceId, aggregateId: runId });
    }

    let answer: ApprovalReply = { reply: "reject" };
    const hookResult = await pluginManager?.fireHook("onPermissionAsk", {
      permission,
      resource: toolName,
      reason,
    });
    if (hookResult?.modified?.reply) {
      answer = { reply: hookResult.modified.reply as PermissionReply };
    } else if (this.deps.approvalStore) {
      // Race the approval wait against the run's abort signal AND a hard
      // timeout so a missed UI reply fails the tool instead of blocking
      // the step until stepTimeout (P0'-4: always set timeoutMs even
      // when a signal is present — signal OR timeout, whichever first).
      //
      // On abort/timeout, awaitReply rejects with AbortError — still emit
      // permission.replied below so the UI clears pendingPermission instead
      // of leaving a stuck dialog.
      const opts = {
        ...(signal ? { signal } : {}),
        timeoutMs: this.approvalTimeoutMs,
      };

      // P2.1: signal that the run is blocked on a user decision.
      await this.appendPersisted({
        id: crypto.randomUUID(), runId, type: "blocked_on_user",
        occurredAt: new Date().toISOString(), traceId,
        data: {
          runId,
          requestId,
          toolName,
          resource: toolName,
          reason: "approval",
          ...(scoped ? { scope: scoped } : {}),
          ...(source !== undefined ? { source } : {}),
        },
      } as Omit<RunEvent, "sequence">);

      try {
        // Prefer the richer variant when the store provides one, so a
        // user-supplied reason rides along with the decision.
        answer = this.deps.approvalStore.awaitReplyWithReason
          ? await this.deps.approvalStore.awaitReplyWithReason(req, opts)
          : { reply: await this.deps.approvalStore.awaitReply(req, opts) };
      } catch (err) {
        const isAbort =
          err instanceof DOMException
            ? err.name === "AbortError"
            : err instanceof Error && err.name === "AbortError";
        answer = { reply: "reject" };
        if (!isAbort) throw err;
        // fall through — emit permission.replied with reject so UI unblocks
      }
    }

    // Persist permission.replied to store (sync for tests) AND publish to bus
    await this.appendPersisted({
      id: crypto.randomUUID(), runId, type: "permission.replied",
      occurredAt: new Date().toISOString(), traceId,
      data: { requestId, reply: answer.reply, ...(answer.reason !== undefined ? { reason: answer.reason } : {}) },
    } as Omit<RunEvent, "sequence">);

    if (this.deps.eventBus) {
      this.deps.eventBus.publish(PermissionReplied, {
        requestId, reply: answer.reply, ...(answer.reason !== undefined ? { reason: answer.reason } : {})
      }, { traceId, aggregateId: runId });
    }
    return answer;
  }

  /**
   * Check whether a previously saved approval exists for this tool+args+agent.
   * Scoped to the args context pattern (e.g. `tool.write_file(src/*)` covers
   * `src/a.ts`), falling back to a whole-tool approval (`tool.write_file`).
   * A matching saved rejection always wins over a saved approval.
   */
  checkSavedApproval(toolName: string, argsOrAgentId?: Record<string, unknown> | string, agentId?: string): boolean {
    const store = this.deps.approvalStore;
    if (!store) return false;
    const args = typeof argsOrAgentId === "object" ? argsOrAgentId : undefined;
    const resolvedAgentId = typeof argsOrAgentId === "string" ? argsOrAgentId : agentId;
    const pattern = extractContextPattern(toolName, args);
    const resource = pattern === "*" ? `tool.${toolName}` : `tool.${toolName}(${pattern})`;
    // Deny always wins — any scoped or whole-tool rejection blocks the call.
    if (store.checkRejection(`tool.${toolName}`, toolName, resolvedAgentId)) return false;
    if (store.checkRejection(resource, toolName, resolvedAgentId)) return false;
    // Pattern-scoped approval first, then whole-tool approval as fallback.
    if (store.checkApproval(resource, toolName, resolvedAgentId)) return true;
    return store.checkApproval(`tool.${toolName}`, toolName, resolvedAgentId);
  }

  /**
   * True when a saved rejection (explicit reject OR approval timeout) covers
   * this exact call. A rejection is terminal for the matching args — callers
   * must fail the tool instead of re-prompting (prevents ask → timeout →
   * ask loops).
   */
  hasSavedRejection(toolName: string, argsOrAgentId?: Record<string, unknown> | string, agentId?: string): boolean {
    const store = this.deps.approvalStore;
    if (!store) return false;
    const args = typeof argsOrAgentId === "object" ? argsOrAgentId : undefined;
    const resolvedAgentId = typeof argsOrAgentId === "string" ? argsOrAgentId : agentId;
    const pattern = extractContextPattern(toolName, args);
    const resource = pattern === "*" ? `tool.${toolName}` : `tool.${toolName}(${pattern})`;
    return (
      store.checkRejection(`tool.${toolName}`, toolName, resolvedAgentId) ||
      store.checkRejection(resource, toolName, resolvedAgentId)
    );
  }

  /** Return all registered dynamic rules (saved allow/deny policies). */
  getDynamicRules(): readonly DynamicRule[] {
    return [...this.dynamicRules];
  }

  /**
   * Persist a saved approval so future matching calls skip the ask dialog.
   * Scoped to the args context pattern — approving `read_file("a.txt")` does
   * NOT auto-approve `read_file("b.txt")` (whole-tool approval requires a call
   * with no scoped context, which resolves to `tool.<name>`).
   */
  saveApproval(toolName: string, argsOrAgentId?: Record<string, unknown> | string, agentId?: string): void {
    const args = typeof argsOrAgentId === "object" ? argsOrAgentId : undefined;
    const resolvedAgentId = typeof argsOrAgentId === "string" ? argsOrAgentId : agentId;
    const pattern = extractContextPattern(toolName, args);
    const resource = pattern === "*" ? `tool.${toolName}` : `tool.${toolName}(${pattern})`;
    this.deps.approvalStore?.saveApproval({
      resource,
      action: toolName,
      ...(resolvedAgentId ? { agentId: resolvedAgentId } : {}),
    });
  }

  /**
   * Persist a saved rejection so future matching calls are auto-denied.
   * Scoped to the args context pattern like {@link saveApproval}.
   */
  saveRejection(toolName: string, argsOrAgentId?: Record<string, unknown> | string, agentId?: string): void {
    const args = typeof argsOrAgentId === "object" ? argsOrAgentId : undefined;
    const resolvedAgentId = typeof argsOrAgentId === "string" ? argsOrAgentId : agentId;
    const pattern = extractContextPattern(toolName, args);
    const resource = pattern === "*" ? `tool.${toolName}` : `tool.${toolName}(${pattern})`;
    this.deps.approvalStore?.saveRejection(
      resource, toolName, resolvedAgentId,
    );
  }
}
