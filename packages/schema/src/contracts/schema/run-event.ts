import { z } from "zod";
import { isRunId, isTraceId } from "../branded.js";
import { RequestContextSchema, SubAgentExecutionSchema } from "./request-context.js";

/* ── Snapshot sub-schemas ── */

/**
 * Simplified message representation for LLM request snapshots.
 *
 * Captures the essential fields needed to reconstruct what the LLM saw.
 * Uses strict role enum (state machine core — not open).
 */
export const LlmSnapshotMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "developer", "tool"]),
  content: z.string(),
  toolCalls: z.array(z.object({
    id: z.string(),
    name: z.string(),
    args: z.unknown(),
  })).optional(),
  toolCallId: z.string().optional(),
});
/** Inferred type of {@link LlmSnapshotMessageSchema}. */
export type LlmSnapshotMessage = z.infer<typeof LlmSnapshotMessageSchema>;

/**
 * Tool definition snapshot for LLM request debugging.
 *
 * Structure follows AGENTS.md §2b (Wire vs Non-Wire):
 * - Top-level `name` / `description` / `parameters` = **wire** (what the LLM sees).
 * - Nested `origin` = **runtime/trajectory only** — never serialized to the provider.
 */
export const LlmSnapshotToolDefSchema = z.object({
  /** Wire name as sent to the provider (e.g. `mcp__server__tool`). */
  name: z.string(),
  description: z.string().optional(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  /** Off-wire provenance — not sent to the LLM. */
  origin: z
    .object({
      /** Canonical tool id (may differ from wire `name`). */
      id: z.string().optional(),
      risk: z.string().optional(),
      /** Non-wire extension bag (e.g. `{ source: "system" | "custom" | "mcp" }`). */
      metadata: z.record(z.string(), z.unknown()).optional(),
      /** MCP-style behavioral hints (readOnly, destructive, …). */
      annotations: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});
/** Inferred type of {@link LlmSnapshotToolDefSchema}. */
export type LlmSnapshotToolDef = z.infer<typeof LlmSnapshotToolDefSchema>;

export {
  LlmSnapshotSelectedToolSchema,
  LlmSnapshotSelectedKnowledgeSchema,
  LlmSnapshotSelectionSchema,
} from "./selection.js";
export type { LlmSnapshotSelection } from "./selection.js";
import { LlmSnapshotSelectionSchema } from "./selection.js";

/* ── Data payload schemas ── */

/** Data payload for the `run.started` event. */
export const RunStartedDataSchema = z.object({
  prompt: z.string(),
  model: z.string(),
  provider: z.string(),
  agentName: z.string().optional(),
  agentId: z.string().optional(),
  sessionId: z.string().optional(),
  /**
   * Parent run for a sub-agent run. Top-level runs omit it; durable hosts use
   * this to persist the Agent execution tree without relying on in-memory state.
   */
  parentRunId: z.string().optional(),
  /** Durable sub-agent contract for tree rendering + budget/allowlist audits. */
  subAgent: SubAgentExecutionSchema.optional(),
  maxSteps: z.number().optional(),
  ctx: RequestContextSchema.optional(),
});
/** Inferred type of {@link RunStartedDataSchema}. */
export type RunStartedData = z.infer<typeof RunStartedDataSchema>;

/** Data payload for the `step.started` event. */
export const StepStartedDataSchema = z.object({
  turn: z.number(),
  step: z.number(),
});
/** Inferred type of {@link StepStartedDataSchema}. */
export type StepStartedData = z.infer<typeof StepStartedDataSchema>;

/** Data payload for the `token.streamed` event. */
export const TokenStreamedDataSchema = z.object({
  content: z.string(),
  step: z.number(),
});
/** Inferred type of {@link TokenStreamedDataSchema}. */
export type TokenStreamedData = z.infer<typeof TokenStreamedDataSchema>;

/** Data payload for the `thinking.started` event. */
export const ThinkingStartedDataSchema = z.object({
  step: z.number(),
  attemptId: z.string().optional(),
});
/** Inferred type of {@link ThinkingStartedDataSchema}. */
export type ThinkingStartedData = z.infer<typeof ThinkingStartedDataSchema>;

/** Data payload for the `thinking.content` event. */
export const ThinkingContentDataSchema = z.object({
  content: z.string(),
  step: z.number(),
});
/** Inferred type of {@link ThinkingContentDataSchema}. */
export type ThinkingContentData = z.infer<typeof ThinkingContentDataSchema>;

/** Data payload for the `thinking.completed` event. */
export const ThinkingCompletedDataSchema = z.object({
  content: z.string(),
  step: z.number(),
  attemptId: z.string().optional(),
  phase: z.enum(["thinking", "main", "repair", "self-correction"]).optional(),
  source: z.enum(["sdk-prepass", "provider"]).optional(),
  outcome: z.enum(["completed", "failed"]).optional(),
  error: z.string().optional(),
  finishReason: z.string().optional(),
  durationMs: z.number().optional(),
  usage: z.object({
    inputTokens: z.number(),
    outputTokens: z.number(),
    reasoningTokens: z.number().optional(),
  }).optional(),
});
/** Inferred type of {@link ThinkingCompletedDataSchema}. */
export type ThinkingCompletedData = z.infer<typeof ThinkingCompletedDataSchema>;

/** Data payload for the `context.compressed` event. */
export const ContextCompressedDataSchema = z.object({
  originalCount: z.number(),
  compressedCount: z.number(),
  summary: z.string().optional(),
  removedMessageIds: z.array(z.string()).optional(),
  /** Whether the pass came from the token threshold or a manual/forced request. */
  trigger: z.enum(["auto", "manual"]).optional(),
});
/** Inferred type of {@link ContextCompressedDataSchema}. */
export type ContextCompressedData = z.infer<typeof ContextCompressedDataSchema>;

/** Data payload for the `token.counted` event. */
export const TokenCountedDataSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number().optional(),
  reasoningTokens: z.number().optional(),
  cacheReadTokens: z.number().optional(),
  cacheWriteTokens: z.number().optional(),
  provider: z.string(),
  model: z.string(),
  step: z.number(),
  source: z.enum(["local", "api"]).optional(),
});
/** Inferred type of {@link TokenCountedDataSchema}. */
export type TokenCountedData = z.infer<typeof TokenCountedDataSchema>;

/** Data payload for the `model.cost` event. */
export const ModelCostDataSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  cost: z.number(),
  model: z.string(),
  provider: z.string(),
  durationMs: z.number(),
  step: z.number(),
});
/** Inferred type of {@link ModelCostDataSchema}. */
export type ModelCostData = z.infer<typeof ModelCostDataSchema>;

/** Data payload for the `tool.invoked` event. */
export const ToolInvokedDataSchema = z.object({
  toolId: z.string(),
  toolName: z.string(),
  input: z.unknown(),
  domain: z.string().optional(),
  decision: z.enum(["allow", "deny", "ask"]).optional(),
  /** Tool provenance — off-wire only (app-set via `metadata.source`). */
  source: z.string().optional(),
  /** Tool risk level from the tool definition — off-wire only. */
  risk: z.string().optional(),
});
/** Inferred type of {@link ToolInvokedDataSchema}. */
export type ToolInvokedData = z.infer<typeof ToolInvokedDataSchema>;

/** Data payload for the `tool.completed` event. */
export const ToolCompletedDataSchema = z.object({
  toolId: z.string(),
  toolName: z.string(),
  output: z.unknown(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  domain: z.string().optional(),
  /** Tool provenance — off-wire only (app-set via `metadata.source`). */
  source: z.string().optional(),
  /** Tool risk level from the tool definition — off-wire only. */
  risk: z.string().optional(),
  /** Wall-clock execution duration in milliseconds. */
  durationMs: z.number().optional(),
});
/** Inferred type of {@link ToolCompletedDataSchema}. */
export type ToolCompletedData = z.infer<typeof ToolCompletedDataSchema>;

/** Data payload for the `tool.failed` event. */
export const ToolFailedDataSchema = z.object({
  toolId: z.string(),
  toolName: z.string(),
  error: z.string(),
  domain: z.string().optional(),
  decision: z.enum(["allow", "deny", "ask"]).optional(),
  /** Tool provenance — off-wire only (app-set via `metadata.source`). */
  source: z.string().optional(),
  /** Tool risk level from the tool definition — off-wire only. */
  risk: z.string().optional(),
  /** Wall-clock execution duration in milliseconds (set when execution started). */
  durationMs: z.number().optional(),
});
/** Inferred type of {@link ToolFailedDataSchema}. */
export type ToolFailedData = z.infer<typeof ToolFailedDataSchema>;

/** Data payload for the `tool.self_correcting` event. */
export const ToolSelfCorrectingDataSchema = z.object({
  toolId: z.string(),
  toolName: z.string(),
  error: z.string(),
  attempt: z.number(),
});
/** Inferred type of {@link ToolSelfCorrectingDataSchema}. */
export type ToolSelfCorrectingData = z.infer<typeof ToolSelfCorrectingDataSchema>;

/** Data payload for the `permission.requested` event. */
export const PermissionRequestedDataSchema = z.object({
  requestId: z.string(),
  toolName: z.string(),
  resource: z.string(),
  reason: z.string(),
  prompt: z.string(),
  /** Permission/rule key (e.g. `tool.read_file` or `doom_loop`). Optional for P1-3. */
  permission: z.string().optional(),
  /**
   * Allow-rule patterns a `"always"` reply would persist (scope the user is
   * granting). Empty/absent → no durable scope beyond the current call.
   */
  scope: z.array(z.string()).optional(),
  /** Origin of the ask (e.g. `rules` | `risk`) for UI explanation. */
  source: z.string().optional(),
});
/** Inferred type of {@link PermissionRequestedDataSchema}. */
export type PermissionRequestedData = z.infer<typeof PermissionRequestedDataSchema>;

/** Data payload for the `permission.replied` event. */
export const PermissionRepliedDataSchema = z.object({
  requestId: z.string(),
  reply: z.enum(["once", "always", "reject"]),
  /** Optional user-supplied reason (typically why a call was rejected). */
  reason: z.string().optional(),
});
/** Inferred type of {@link PermissionRepliedDataSchema}. */
export type PermissionRepliedData = z.infer<typeof PermissionRepliedDataSchema>;

/** Valid step type identifiers. Single source of truth for agent step types. */
export const STEP_TYPES = [
  "analyzing_codebase",
  "searching_files",
  "reading_file",
  "generating_patch",
  "running_tests",
  "executing_bash",
  "thinking",
  "writing_file",
  "compiling",
  "idle",
] as const;

/** Data payload for the `step.type_changed` event. */
export const StepTypeChangedDataSchema = z.object({
  stepType: z.enum(STEP_TYPES),
  stepNumber: z.number(),
  toolName: z.string().optional(),
  detail: z.string().optional(),
});
/** Inferred type of {@link StepTypeChangedDataSchema}. */
export type StepTypeChangedData = z.infer<typeof StepTypeChangedDataSchema>;

/** Data payload for the `turn.started` event. */
export const TurnStartedDataSchema = z.object({
  turn: z.number(),
});
/** Inferred type of {@link TurnStartedDataSchema}. */
export type TurnStartedData = z.infer<typeof TurnStartedDataSchema>;

/** Data payload for the `turn.end` event. */
export const TurnEndedDataSchema = z.object({
  turn: z.number(),
  reason: z.enum(["completed", "aborted", "blocked", "error", "max_tokens", "interrupted"]),
});
/** Inferred type of {@link TurnEndedDataSchema}. */
export type TurnEndedData = z.infer<typeof TurnEndedDataSchema>;

/** Data payload for the `agent.handoff` event. */
export const AgentHandoffDataSchema = z.object({
  fromAgentId: z.string(),
  toAgentId: z.string(),
  reason: z.string(),
  summary: z.string().optional(),
  /** P1.1: a handoff is the `mode: "handoff"` execution contract. */
  subAgent: SubAgentExecutionSchema.optional(),
});
/** Inferred type of {@link AgentHandoffDataSchema}. */
export type AgentHandoffData = z.infer<typeof AgentHandoffDataSchema>;

/** Data payload for the `llm.retry` event. */
export const LlmRetryDataSchema = z.object({
  attempt: z.number(),
  delayMs: z.number(),
  reason: z.string(),
  provider: z.string().optional(),
});
/** Inferred type of {@link LlmRetryDataSchema}. */
export type LlmRetryData = z.infer<typeof LlmRetryDataSchema>;

/** Data payload for the `llm.retry_started` event. */
export const LlmRetryStartedDataSchema = z.object({
  attempt: z.number(),
});
/** Inferred type of {@link LlmRetryStartedDataSchema}. */
export type LlmRetryStartedData = z.infer<typeof LlmRetryStartedDataSchema>;

/** Data payload for the `llm.failover` event. */
export const LlmFailoverDataSchema = z.object({
  fromProvider: z.string(),
  fromModel: z.string(),
  toProvider: z.string(),
  toModel: z.string(),
  reason: z.string(),
});
/** Inferred type of {@link LlmFailoverDataSchema}. */
export type LlmFailoverData = z.infer<typeof LlmFailoverDataSchema>;

/** Data payload for the `approval.asked` event. */
export const ApprovalAskedDataSchema = z.object({
  requestId: z.string(),
  toolName: z.string(),
  resource: z.string(),
  reason: z.string(),
});
/** Inferred type of {@link ApprovalAskedDataSchema}. */
export type ApprovalAskedData = z.infer<typeof ApprovalAskedDataSchema>;

/** Data payload for the `approval.decided` event. */
export const ApprovalDecidedDataSchema = z.object({
  requestId: z.string(),
  decision: z.enum(["allow", "deny", "unavailable"]),
});
/** Inferred type of {@link ApprovalDecidedDataSchema}. */
export type ApprovalDecidedData = z.infer<typeof ApprovalDecidedDataSchema>;

/** Data payload for the `tool.cancelled` event. */
export const ToolCancelledDataSchema = z.object({
  toolId: z.string(),
  toolName: z.string(),
  callId: z.string().optional(),
});
/** Inferred type of {@link ToolCancelledDataSchema}. */
export type ToolCancelledData = z.infer<typeof ToolCancelledDataSchema>;

/**
 * A single todo item in the agent's task list.
 *
 * Canonical superset of the ecosystem shape (Claude Code `TodoWrite`,
 * opencode `todowrite`, DeepSeek `todo_write`): `content` is the imperative
 * label, `activeForm` its continuous-present variant shown while in progress.
 */
export const TodoItemSchema = z.object({
  id: z.string(),
  content: z.string(),
  /** Continuous-present form of `content` (e.g. "Running tests"). */
  activeForm: z.string().optional(),
  status: z.enum(["pending", "in_progress", "completed", "cancelled"]),
  priority: z.enum(["high", "medium", "low"]).optional(),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
  /** Extensible bag — kept off-wire (never serialized to the provider). */
  metadata: z.record(z.string(), z.unknown()).optional(),
});
/** Inferred type of {@link TodoItemSchema}. */
export type TodoItem = z.infer<typeof TodoItemSchema>;

/**
 * Data payload for the `todo.updated` event — a full snapshot of the session's
 * task list (last-write-wins, no deltas). Durable so the UI can replay it.
 */
export const TodoUpdatedDataSchema = z.object({
  /** Session that owns the task list (absent on legacy/global writes). */
  sessionId: z.string().optional(),
  todos: z.array(TodoItemSchema),
});
/** Inferred type of {@link TodoUpdatedDataSchema}. */
export type TodoUpdatedData = z.infer<typeof TodoUpdatedDataSchema>;

/** A single selectable option for a question. */
export const QuestionOptionSchema = z.object({
  label: z.string(),
  description: z.string().optional(),
});
/** Inferred type of {@link QuestionOptionSchema}. */
export type QuestionOption = z.infer<typeof QuestionOptionSchema>;

/** One question within a `question.requested` batch (1–4 per request). */
export const QuestionItemSchema = z.object({
  /** Short title for the question (≤ 30 chars). */
  header: z.string(),
  /** The question text shown to the user. */
  question: z.string(),
  /** Predefined answer options; absent → free-text answer. */
  options: z.array(QuestionOptionSchema).optional(),
  /** Allow selecting multiple options (default false). */
  multiple: z.boolean().optional(),
});
/** Inferred type of {@link QuestionItemSchema}. */
export type QuestionItem = z.infer<typeof QuestionItemSchema>;

/**
 * Data payload for the `question.requested` durable event — the agent is
 * blocked awaiting a user answer (HITL). Durable so the UI can replay it when
 * a client reconnects; the reply resolves the pending request.
 */
export const QuestionRequestedDataSchema = z.object({
  requestId: z.string(),
  /** Session that owns the request (absent on legacy/global writes). */
  sessionId: z.string().optional(),
  questions: z.array(QuestionItemSchema),
  /** Offer an "Other" free-text option even when options are predefined. */
  allowCustom: z.boolean().optional(),
  /** Epoch ms after which the question expires (graceful expiry). */
  expiresAt: z.number().optional(),
});
/** Inferred type of {@link QuestionRequestedDataSchema}. */
export type QuestionRequestedData = z.infer<typeof QuestionRequestedDataSchema>;

/** Answer to a single question in a batch. */
export const QuestionAnswerSchema = z.object({
  /** Matches the `header` of the corresponding {@link QuestionItem}. */
  header: z.string(),
  /** Selected option labels (empty for free-text-only answers). */
  selected: z.array(z.string()),
  /** Free-text ("Other") answer, when the user typed one. */
  text: z.string().optional(),
});
/** Inferred type of {@link QuestionAnswerSchema}. */
export type QuestionAnswer = z.infer<typeof QuestionAnswerSchema>;

/**
 * Item-level HITL signal (P2.1) — a run is blocked on a user decision.
 * This is additive to the durable `question.*`/`plan.*`/`permission.*` events.
 */
export const BlockedOnUserDataSchema = z.object({
  runId: z.string(),
  /** Corresponding request id (question, plan, approval, elicitation). */
  requestId: z.string().optional(),
  /** Session that owns the request. */
  sessionId: z.string().optional(),
  toolName: z.string().optional(),
  reason: z.enum(["approval", "question", "plan", "elicitation"]),
  expiresAt: z.number().optional(),
});
/** Inferred type of {@link BlockedOnUserDataSchema}. */
export type BlockedOnUserData = z.infer<typeof BlockedOnUserDataSchema>;

/** Zod schema for the `question.replied` event. */
export const QuestionRepliedDataSchema = z.object({
  requestId: z.string(),
  action: z.enum(["accept", "decline", "cancel"]),
  /** Present only when `action === "accept"`. */
  answers: z.array(QuestionAnswerSchema).optional(),
});
/** Inferred type of {@link QuestionRepliedDataSchema}. */
export type QuestionRepliedData = z.infer<typeof QuestionRepliedDataSchema>;

/** Delivery mode of an elicitation (MCP `elicitation/create`). */
export const ElicitationModeSchema = z.enum(["form", "url"]);
/** Inferred type of {@link ElicitationModeSchema}. */
export type ElicitationMode = z.infer<typeof ElicitationModeSchema>;

/**
 * A single primitive field in an elicitation form — a flattened, client-safe
 * subset of JSON Schema (MCP elicitation `requestedSchema`).
 */
export const ElicitationFieldSchemaSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("string"),
    title: z.string().optional(),
    description: z.string().optional(),
    enum: z.array(z.string()).optional(),
    enumNames: z.array(z.string()).optional(),
    default: z.string().optional(),
    format: z.string().optional(),
    minLength: z.number().optional(),
    maxLength: z.number().optional(),
  }),
  z.object({
    type: z.literal("number"),
    title: z.string().optional(),
    description: z.string().optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    default: z.number().optional(),
  }),
  z.object({
    type: z.literal("integer"),
    title: z.string().optional(),
    description: z.string().optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    default: z.number().optional(),
  }),
  z.object({
    type: z.literal("boolean"),
    title: z.string().optional(),
    description: z.string().optional(),
    default: z.boolean().optional(),
  }),
]);
/** Inferred type of {@link ElicitationFieldSchemaSchema}. */
export type ElicitationFieldSchema = z.infer<typeof ElicitationFieldSchemaSchema>;

/** Flat form schema for a form-mode elicitation request. */
export const ElicitationRequestedSchemaSchema = z.object({
  type: z.literal("object"),
  properties: z.record(z.string(), ElicitationFieldSchemaSchema),
  required: z.array(z.string()).optional(),
});
/** Inferred type of {@link ElicitationRequestedSchemaSchema}. */
export type ElicitationRequestedSchema = z.infer<
  typeof ElicitationRequestedSchemaSchema
>;

/**
 * Data payload for the `elicitation.requested` durable event — the agent is
 * blocked awaiting a structured user response (MCP elicitation). Durable so the
 * UI can replay it when a client reconnects; the reply resolves the request.
 */
export const ElicitationRequestedDataSchema = z.object({
  requestId: z.string(),
  /** Session that owns the request (absent on legacy/global writes). */
  sessionId: z.string().optional(),
  /** Human-readable prompt shown above the form. */
  message: z.string(),
  /** `form` (default) renders a schema-driven form; `url` prompts to open a link. */
  mode: ElicitationModeSchema.optional(),
  /** Target URL when `mode === "url"`. */
  url: z.string().optional(),
  /** Flat form schema when `mode === "form"`. */
  requestedSchema: ElicitationRequestedSchemaSchema.optional(),
  /** Epoch ms after which the request expires (graceful expiry). */
  expiresAt: z.number().optional(),
});
/** Inferred type of {@link ElicitationRequestedDataSchema}. */
export type ElicitationRequestedData = z.infer<
  typeof ElicitationRequestedDataSchema
>;

/** Data payload for the `elicitation.replied` durable event. */
export const ElicitationRepliedDataSchema = z.object({
  requestId: z.string(),
  action: z.enum(["accept", "decline", "cancel"]),
  /** Accepted form values (present only when `action === "accept"`). */
  content: z.record(z.string(), z.unknown()).optional(),
});
/** Inferred type of {@link ElicitationRepliedDataSchema}. */
export type ElicitationRepliedData = z.infer<
  typeof ElicitationRepliedDataSchema
>;

/** A single step in a plan presented for approval (`plan.requested`). */
export const PlanApprovalStepSchema = z.object({
  /** Stable step id; the UI falls back to the array index when absent. */
  id: z.string().optional(),
  /** The step text shown to the user. */
  text: z.string(),
  /** Optional per-step status hint ("pending" | "in_progress" | "completed" | …). */
  status: z.string().optional(),
});
/** Inferred type of {@link PlanApprovalStepSchema}. */
export type PlanApprovalStep = z.infer<typeof PlanApprovalStepSchema>;

/**
 * Data payload for the `plan.requested` durable event — the agent presented a
 * plan and is blocked awaiting the user's decision (HITL). Durable so the UI
 * can replay it when a client reconnects.
 */
export const PlanRequestedDataSchema = z.object({
  requestId: z.string(),
  /** Session that owns the request (absent on legacy/global writes). */
  sessionId: z.string().optional(),
  /** Short plan title shown as the card heading. */
  title: z.string().optional(),
  /** Ordered plan steps. */
  steps: z.array(PlanApprovalStepSchema),
  /** Optional rationale the agent is proposing the plan. */
  explanation: z.string().optional(),
  /** Epoch ms after which the request expires (graceful expiry). */
  expiresAt: z.number().optional(),
});
/** Inferred type of {@link PlanRequestedDataSchema}. */
export type PlanRequestedData = z.infer<typeof PlanRequestedDataSchema>;

/** Terminal decision for a plan reply. */
export const PlanDecisionSchema = z.enum(["approve", "request_changes", "cancel"]);
/** Inferred type of {@link PlanDecisionSchema}. */
export type PlanDecision = z.infer<typeof PlanDecisionSchema>;

/** Data payload for the `plan.replied` durable event. */
export const PlanRepliedDataSchema = z.object({
  requestId: z.string(),
  decision: PlanDecisionSchema,
  /** User feedback, typically present when `decision === "request_changes"`. */
  feedback: z.string().optional(),
});
/** Inferred type of {@link PlanRepliedDataSchema}. */
export type PlanRepliedData = z.infer<typeof PlanRepliedDataSchema>;

/** Semantic color for a surface callout/badge. */
export const UiSurfaceToneSchema = z.enum(["neutral", "info", "success", "warning", "danger"]);
/** Inferred type of {@link UiSurfaceToneSchema}. */
export type UiSurfaceTone = z.infer<typeof UiSurfaceToneSchema>;

/**
 * A clickable button inside an `actions` component. Clicking it makes the
 * client send a `ui.action` message back to the agent with `surfaceId` + `id`.
 */
export const UiSurfaceActionItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  tone: UiSurfaceToneSchema.optional(),
  value: z.string().optional(),
});
/** Inferred type of {@link UiSurfaceActionItemSchema}. */
export type UiSurfaceActionItem = z.infer<typeof UiSurfaceActionItemSchema>;

/**
 * A single component inside a generative-UI surface — a closed, client-rendered
 * whitelist. New component types must be added here AND to the approved
 * renderer catalog. The `html` escape hatch is rendered by clients inside a
 * sandboxed iframe (opaque origin, CSP injected); scripts only run when
 * `allowScripts` is set.
 */
export const UiSurfaceComponentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("markdown"), markdown: z.string() }),
  z.object({
    type: z.literal("keyValue"),
    items: z.array(z.object({ label: z.string(), value: z.string() })),
  }),
  z.object({
    type: z.literal("table"),
    columns: z.array(z.string()),
    rows: z.array(z.array(z.string())),
  }),
  z.object({
    type: z.literal("callout"),
    tone: UiSurfaceToneSchema.optional(),
    title: z.string().optional(),
    text: z.string(),
  }),
  z.object({
    type: z.literal("codeBlock"),
    language: z.string().optional(),
    code: z.string(),
  }),
  z.object({
    type: z.literal("progress"),
    value: z.number(),
    max: z.number().optional(),
    label: z.string().optional(),
  }),
  z.object({
    type: z.literal("badge"),
    label: z.string(),
    tone: UiSurfaceToneSchema.optional(),
  }),
  z.object({
    type: z.literal("list"),
    items: z.array(z.string()),
    ordered: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("actions"),
    items: z.array(UiSurfaceActionItemSchema),
  }),
  z.object({
    type: z.literal("html"),
    html: z.string().max(120_000),
    title: z.string().max(200).optional(),
    height: z.number().min(80).max(1200).optional(),
    allowScripts: z.boolean().optional(),
  }),
]);
/** Inferred type of {@link UiSurfaceComponentSchema}. */
export type UiSurfaceComponent = z.infer<typeof UiSurfaceComponentSchema>;

/** A named generative-UI surface the agent renders for the user. */
export const UiSurfaceSchema = z.object({
  surfaceId: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  components: z.array(UiSurfaceComponentSchema),
});
/** Inferred type of {@link UiSurfaceSchema}. */
export type UiSurface = z.infer<typeof UiSurfaceSchema>;

/**
 * Data payload for the `ui.surface` durable event — full-surface snapshot
 * (last-write-wins); `action: "delete"` removes it. Durable so the UI replays.
 */
export const UiSurfaceDataSchema = z.object({
  surfaceId: z.string(),
  /** Session that owns the surface (absent on legacy/global writes). */
  sessionId: z.string().optional(),
  action: z.enum(["upsert", "delete"]).optional(),
  surface: UiSurfaceSchema.optional(),
});
/** Inferred type of {@link UiSurfaceDataSchema}. */
export type UiSurfaceData = z.infer<typeof UiSurfaceDataSchema>;

/** Data payload for the `request.header` event. */
export const RequestHeaderDataSchema = z.object({
  provider: z.string(),
  model: z.string(),
  reason: z.enum(["initial", "resume", "change", "series"]),
});
/** Inferred type of {@link RequestHeaderDataSchema}. */
export type RequestHeaderData = z.infer<typeof RequestHeaderDataSchema>;

/** Data payload for the `request.context` event. */
export const RequestContextDataSchema = z.object({
  provider: z.string(),
  model: z.string(),
  contextWindow: z.number().optional(),
});
/** Inferred type of {@link RequestContextDataSchema}. */
export type RequestContextData = z.infer<typeof RequestContextDataSchema>;

/**
 * Data payload for the `llm.request` event.
 *
 * Grouped (not flat) so consumers can distinguish layers:
 * - `params` — generation knobs sent toward the provider
 * - `prompt` — assembled prompt summary (always captured)
 * - top-level `messages`/`tools`/`selection`/`agent` — optional full snapshot
 */
export const LlmRequestDataSchema = z.object({
  step: z.number(),
  attemptId: z.string().optional(),
  phase: z.enum(["thinking", "main", "repair", "self-correction"]).optional(),
  model: z.string(),
  provider: z.string().optional(),
  tokenBudget: z.object({
    requestedMaxTokens: z.number().optional(),
    effectiveMaxTokens: z.number().optional(),
    contextLimit: z.number().optional(),
    estimatedInputTokens: z.number().optional(),
    clampMargin: z.number().optional(),
  }).optional(),

  /** Generation / sampling knobs (wire may still differ in casing). */
  params: z
    .object({
      temperature: z.number().optional(),
      maxTokens: z.number().optional(),
      maxCompletionTokens: z.number().optional(),
      thinkingBudget: z.number().optional(),
      topP: z.number().optional(),
      stopSequences: z.array(z.string()).optional(),
      frequencyPenalty: z.number().optional(),
      presencePenalty: z.number().optional(),
      toolChoice: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
      parallelToolCalls: z.boolean().optional(),
      responseFormat: z.record(z.string(), z.unknown()).optional(),
      stream: z.boolean().optional(),
      seed: z.number().optional(),
      user: z.string().optional(),
      logitBias: z.record(z.string(), z.number()).optional(),
      logprobs: z.boolean().optional(),
      topLogprobs: z.number().optional(),
      reasoningEffort: z.string().optional(),
    })
    .optional(),

  /** Prompt assembly summary — present even when full snapshot is off. */
  prompt: z
    .object({
      systemPromptLength: z.number().optional(),
      systemPrompt: z.string().optional(),
      messageCount: z.number().optional(),
      toolCount: z.number().optional(),
    })
    .optional(),

  /** Full messages array sent to LLM. Only captured when snapshot enabled. */
  messages: z.array(LlmSnapshotMessageSchema).optional(),
  /** Tool definitions with schemas. Only captured when snapshot enabled. */
  tools: z.array(LlmSnapshotToolDefSchema).optional(),
  /** User-selected resources from composer. */
  selection: LlmSnapshotSelectionSchema.optional(),
  /** Agent identity at time of request. */
  agent: z.object({
    id: z.string().optional(),
    name: z.string().optional(),
  }).optional(),
});
/** Inferred type of {@link LlmRequestDataSchema}. */
export type LlmRequestData = z.infer<typeof LlmRequestDataSchema>;

/** Data payload for the `step.completed` event. */
export const StepCompletedDataSchema = z.object({
  turn: z.number(),
  step: z.number(),
  toolCallCount: z.number(),
});
/** Inferred type of {@link StepCompletedDataSchema}. */
export type StepCompletedData = z.infer<typeof StepCompletedDataSchema>;

/** Data payload for the `step.failed` event. */
export const StepFailedDataSchema = z.object({
  turn: z.number(),
  step: z.number(),
  reason: z.string(),
  error: z.string().optional(),
});
/** Inferred type of {@link StepFailedDataSchema}. */
export type StepFailedData = z.infer<typeof StepFailedDataSchema>;

/** Data payload for the `run.completed` event. */
export const RunCompletedDataSchema = z.object({
  status: z.enum(["succeeded", "failed"]),
  /** True when the run was cancelled (status is still "failed" — the status
   * enum stays closed so consumers can rely on exactly two terminal outcomes;
   * the cancelled flag disambiguates a user cancel from a genuine failure). */
  cancelled: z.boolean().optional(),
  output: z.string().optional(),
  error: z.string().optional(),
  totalSteps: z.number().optional(),
  durationMs: z.number().optional(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  reasoningTokens: z.number().optional(),
  provider: z.string().optional(),
});
/** Inferred type of {@link RunCompletedDataSchema}. */
export type RunCompletedData = z.infer<typeof RunCompletedDataSchema>;

/** Data payload for the `llm.response` event. */
export const LlmResponseDataSchema = z.object({
  /** Step number this response belongs to (matches llm.request.step). */
  step: z.number().optional(),
  attemptId: z.string().optional(),
  phase: z.enum(["thinking", "main", "repair", "self-correction"]).optional(),
  outcome: z.enum(["completed", "failed", "incomplete"]).optional(),
  error: z.string().optional(),
  /** Full assistant response text. */
  content: z.string(),
  /** Tool calls requested by the model. */
  toolCalls: z.array(z.object({
    id: z.string(),
    name: z.string(),
    args: z.unknown(),
  })).optional(),
  /** Why the model stopped generating. */
  finishReason: z.string().optional(),
  /** Token usage breakdown. */
  usage: z.object({
    inputTokens: z.number(),
    outputTokens: z.number(),
    reasoningTokens: z.number().optional(),
    cacheReadTokens: z.number().optional(),
    cacheWriteTokens: z.number().optional(),
  }),
  /** Duration of the model call in milliseconds. */
  durationMs: z.number(),
  /** Model that actually responded (may differ from request). */
  model: z.string().optional(),
  /** Provider that handled the request. */
  provider: z.string().optional(),
  /** Extensible metadata. */
  metadata: z.record(z.string(), z.unknown()).optional(),
});
/** Inferred type of {@link LlmResponseDataSchema}. */
export type LlmResponseData = z.infer<typeof LlmResponseDataSchema>;

/* ── Event wrapper schema factory ── */

const EventBaseSchema = z.object({
  id: z.string().min(1),
  runId: z.string().refine(isRunId, "Invalid RunId"),
  sequence: z.number().int().nonnegative(),
  type: z.string(),
  occurredAt: z.string().datetime(),
  traceId: z.string().refine(isTraceId, "Invalid TraceId"),
  persist: z.boolean().optional(),
  version: z.number().int().nonnegative().optional(),
});

function eventSchema<T extends z.ZodTypeAny>(dataSchema: T, eventType: z.ZodLiteral<string>) {
  return EventBaseSchema.extend({
    type: eventType,
    data: dataSchema,
  });
}

/* ── Individual event schemas ── */

/** Zod schema for the `blocked_on_user` event (P2.1). */
export const BlockedOnUserEventSchema = eventSchema(BlockedOnUserDataSchema, z.literal("blocked_on_user"));
/** Inferred type of {@link BlockedOnUserEventSchema}. */
export type BlockedOnUserEvent = z.infer<typeof BlockedOnUserEventSchema>;

/** Zod schema for the `run.started` event. */
export const RunStartedEventSchema = eventSchema(RunStartedDataSchema, z.literal("run.started"));
/** Inferred type of {@link RunStartedEventSchema}. */
export type RunStartedEvent = z.infer<typeof RunStartedEventSchema>;

/** Zod schema for the `step.started` event. */
export const StepStartedEventSchema = eventSchema(StepStartedDataSchema, z.literal("step.started"));
/** Inferred type of {@link StepStartedEventSchema}. */
export type StepStartedEvent = z.infer<typeof StepStartedEventSchema>;

/** Zod schema for the `token.streamed` event. */
export const TokenStreamedEventSchema = eventSchema(TokenStreamedDataSchema, z.literal("token.streamed"));
/** Inferred type of {@link TokenStreamedEventSchema}. */
export type TokenStreamedEvent = z.infer<typeof TokenStreamedEventSchema>;

/** Zod schema for the `thinking.started` event. */
export const ThinkingStartedEventSchema = eventSchema(ThinkingStartedDataSchema, z.literal("thinking.started"));
/** Inferred type of {@link ThinkingStartedEventSchema}. */
export type ThinkingStartedEvent = z.infer<typeof ThinkingStartedEventSchema>;

/** Zod schema for the `thinking.content` event. */
export const ThinkingContentEventSchema = eventSchema(ThinkingContentDataSchema, z.literal("thinking.content"));
/** Inferred type of {@link ThinkingContentEventSchema}. */
export type ThinkingContentEvent = z.infer<typeof ThinkingContentEventSchema>;

/** Zod schema for the `thinking.completed` event. */
export const ThinkingCompletedEventSchema = eventSchema(ThinkingCompletedDataSchema, z.literal("thinking.completed"));
/** Inferred type of {@link ThinkingCompletedEventSchema}. */
export type ThinkingCompletedEvent = z.infer<typeof ThinkingCompletedEventSchema>;

/** Zod schema for the `context.compressed` event. */
export const ContextCompressedEventSchema = eventSchema(ContextCompressedDataSchema, z.literal("context.compressed"));
/** Inferred type of {@link ContextCompressedEventSchema}. */
export type ContextCompressedEvent = z.infer<typeof ContextCompressedEventSchema>;

/** Zod schema for the `token.counted` event. */
export const TokenCountedEventSchema = eventSchema(TokenCountedDataSchema, z.literal("token.counted"));
/** Inferred type of {@link TokenCountedEventSchema}. */
export type TokenCountedEvent = z.infer<typeof TokenCountedEventSchema>;

/** Zod schema for the `model.cost` event. */
export const ModelCostEventSchema = eventSchema(ModelCostDataSchema, z.literal("model.cost"));
/** Inferred type of {@link ModelCostEventSchema}. */
export type ModelCostEvent = z.infer<typeof ModelCostEventSchema>;

/** Zod schema for the `tool.invoked` event. */
export const ToolInvokedEventSchema = eventSchema(ToolInvokedDataSchema, z.literal("tool.invoked"));
/** Inferred type of {@link ToolInvokedEventSchema}. */
export type ToolInvokedEvent = z.infer<typeof ToolInvokedEventSchema>;

/** Zod schema for the `tool.completed` event. */
export const ToolCompletedEventSchema = eventSchema(ToolCompletedDataSchema, z.literal("tool.completed"));
/** Inferred type of {@link ToolCompletedEventSchema}. */
export type ToolCompletedEvent = z.infer<typeof ToolCompletedEventSchema>;

/** Zod schema for the `tool.failed` event. */
export const ToolFailedEventSchema = eventSchema(ToolFailedDataSchema, z.literal("tool.failed"));
/** Inferred type of {@link ToolFailedEventSchema}. */
export type ToolFailedEvent = z.infer<typeof ToolFailedEventSchema>;

/** Zod schema for the `tool.self_correcting` event. */
export const ToolSelfCorrectingEventSchema = eventSchema(ToolSelfCorrectingDataSchema, z.literal("tool.self_correcting"));
/** Inferred type of {@link ToolSelfCorrectingEventSchema}. */
export type ToolSelfCorrectingEvent = z.infer<typeof ToolSelfCorrectingEventSchema>;

/** Zod schema for the `step.completed` event. */
export const StepCompletedEventSchema = eventSchema(StepCompletedDataSchema, z.literal("step.completed"));
/** Inferred type of {@link StepCompletedEventSchema}. */
export type StepCompletedEvent = z.infer<typeof StepCompletedEventSchema>;

/** Zod schema for the `step.failed` event. */
export const StepFailedEventSchema = eventSchema(StepFailedDataSchema, z.literal("step.failed"));
/** Inferred type of {@link StepFailedEventSchema}. */
export type StepFailedEvent = z.infer<typeof StepFailedEventSchema>;

/** Zod schema for the `run.completed` event. */
export const RunCompletedEventSchema = eventSchema(RunCompletedDataSchema, z.literal("run.completed"));
/** Inferred type of {@link RunCompletedEventSchema}. */
export type RunCompletedEvent = z.infer<typeof RunCompletedEventSchema>;

/** Zod schema for the `permission.requested` event. */
export const PermissionRequestedEventSchema = eventSchema(PermissionRequestedDataSchema, z.literal("permission.requested"));
/** Inferred type of {@link PermissionRequestedEventSchema}. */
export type PermissionRequestedEvent = z.infer<typeof PermissionRequestedEventSchema>;

/** Zod schema for the `permission.replied` event. */
export const PermissionRepliedEventSchema = eventSchema(PermissionRepliedDataSchema, z.literal("permission.replied"));
/** Inferred type of {@link PermissionRepliedEventSchema}. */
export type PermissionRepliedEvent = z.infer<typeof PermissionRepliedEventSchema>;

/** Zod schema for the `step.type_changed` event. */
export const StepTypeChangedEventSchema = eventSchema(StepTypeChangedDataSchema, z.literal("step.type_changed"));
/** Inferred type of {@link StepTypeChangedEventSchema}. */
export type StepTypeChangedEvent = z.infer<typeof StepTypeChangedEventSchema>;

/** Zod schema for the `turn.started` event. */
export const TurnStartedEventSchema = eventSchema(TurnStartedDataSchema, z.literal("turn.started"));
/** Inferred type of {@link TurnStartedEventSchema}. */
export type TurnStartedEvent = z.infer<typeof TurnStartedEventSchema>;

/** Zod schema for the `turn.end` event. */
export const TurnEndEventSchema = eventSchema(TurnEndedDataSchema, z.literal("turn.end"));
/** Inferred type of {@link TurnEndEventSchema}. */
export type TurnEndEvent = z.infer<typeof TurnEndEventSchema>;

/** Zod schema for the `agent.handoff` event. */
export const AgentHandoffEventSchema = eventSchema(AgentHandoffDataSchema, z.literal("agent.handoff"));
/** Inferred type of {@link AgentHandoffEventSchema}. */
export type AgentHandoffEvent = z.infer<typeof AgentHandoffEventSchema>;

/** Zod schema for the `llm.retry` event. */
export const LlmRetryEventSchema = eventSchema(LlmRetryDataSchema, z.literal("llm.retry"));
/** Inferred type of {@link LlmRetryEventSchema}. */
export type LlmRetryEvent = z.infer<typeof LlmRetryEventSchema>;

/** Zod schema for the `llm.retry_started` event. */
export const LlmRetryStartedEventSchema = eventSchema(LlmRetryStartedDataSchema, z.literal("llm.retry_started"));
/** Inferred type of {@link LlmRetryStartedEventSchema}. */
export type LlmRetryStartedEvent = z.infer<typeof LlmRetryStartedEventSchema>;

/** Zod schema for the `llm.failover` event. */
export const LlmFailoverEventSchema = eventSchema(LlmFailoverDataSchema, z.literal("llm.failover"));
/** Inferred type of {@link LlmFailoverEventSchema}. */
export type LlmFailoverEvent = z.infer<typeof LlmFailoverEventSchema>;

/** Zod schema for the `approval.asked` event. */
export const ApprovalAskedEventSchema = eventSchema(ApprovalAskedDataSchema, z.literal("approval.asked"));
/** Inferred type of {@link ApprovalAskedEventSchema}. */
export type ApprovalAskedEvent = z.infer<typeof ApprovalAskedEventSchema>;

/** Zod schema for the `approval.decided` event. */
export const ApprovalDecidedEventSchema = eventSchema(ApprovalDecidedDataSchema, z.literal("approval.decided"));
/** Inferred type of {@link ApprovalDecidedEventSchema}. */
export type ApprovalDecidedEvent = z.infer<typeof ApprovalDecidedEventSchema>;

/** Zod schema for the `tool.cancelled` event. */
export const ToolCancelledEventSchema = eventSchema(ToolCancelledDataSchema, z.literal("tool.cancelled"));
/** Inferred type of {@link ToolCancelledEventSchema}. */
export type ToolCancelledEvent = z.infer<typeof ToolCancelledEventSchema>;

/** Zod schema for the `todo.updated` event. */
export const TodoUpdatedEventSchema = eventSchema(TodoUpdatedDataSchema, z.literal("todo.updated"));
/** Inferred type of {@link TodoUpdatedEventSchema}. */
export type TodoUpdatedEvent = z.infer<typeof TodoUpdatedEventSchema>;

/** Zod schema for the `question.requested` event. */
export const QuestionRequestedEventSchema = eventSchema(QuestionRequestedDataSchema, z.literal("question.requested"));
/** Inferred type of {@link QuestionRequestedEventSchema}. */
export type QuestionRequestedEvent = z.infer<typeof QuestionRequestedEventSchema>;

/** Zod schema for the `question.replied` event. */
export const QuestionRepliedEventSchema = eventSchema(QuestionRepliedDataSchema, z.literal("question.replied"));
/** Inferred type of {@link QuestionRepliedEventSchema}. */
export type QuestionRepliedEvent = z.infer<typeof QuestionRepliedEventSchema>;

/** Zod schema for the `elicitation.requested` event. */
export const ElicitationRequestedEventSchema = eventSchema(ElicitationRequestedDataSchema, z.literal("elicitation.requested"));
/** Inferred type of {@link ElicitationRequestedEventSchema}. */
export type ElicitationRequestedEvent = z.infer<typeof ElicitationRequestedEventSchema>;

/** Zod schema for the `elicitation.replied` event. */
export const ElicitationRepliedEventSchema = eventSchema(ElicitationRepliedDataSchema, z.literal("elicitation.replied"));
/** Inferred type of {@link ElicitationRepliedEventSchema}. */
export type ElicitationRepliedEvent = z.infer<typeof ElicitationRepliedEventSchema>;

/** Zod schema for the `plan.requested` event. */
export const PlanRequestedEventSchema = eventSchema(PlanRequestedDataSchema, z.literal("plan.requested"));
/** Inferred type of {@link PlanRequestedEventSchema}. */
export type PlanRequestedEvent = z.infer<typeof PlanRequestedEventSchema>;

/** Zod schema for the `plan.replied` event. */
export const PlanRepliedEventSchema = eventSchema(PlanRepliedDataSchema, z.literal("plan.replied"));
/** Inferred type of {@link PlanRepliedEventSchema}. */
export type PlanRepliedEvent = z.infer<typeof PlanRepliedEventSchema>;

/** Zod schema for the `ui.surface` event. */
export const UiSurfaceEventSchema = eventSchema(UiSurfaceDataSchema, z.literal("ui.surface"));
/** Inferred type of {@link UiSurfaceEventSchema}. */
export type UiSurfaceEvent = z.infer<typeof UiSurfaceEventSchema>;

/** Zod schema for the `request.header` event. */
export const RequestHeaderEventSchema = eventSchema(RequestHeaderDataSchema, z.literal("request.header"));
/** Inferred type of {@link RequestHeaderEventSchema}. */
export type RequestHeaderEvent = z.infer<typeof RequestHeaderEventSchema>;

/** Zod schema for the `request.context` event. */
export const RequestContextEventSchema = eventSchema(RequestContextDataSchema, z.literal("request.context"));
/** Inferred type of {@link RequestContextEventSchema}. */
export type RequestContextEvent = z.infer<typeof RequestContextEventSchema>;

/** Zod schema for the `llm.request` event. */
export const LlmRequestEventSchema = eventSchema(LlmRequestDataSchema, z.literal("llm.request"));
/** Inferred type of {@link LlmRequestEventSchema}. */
export type LlmRequestEvent = z.infer<typeof LlmRequestEventSchema>;

/** Zod schema for the `llm.response` event. */
export const LlmResponseEventSchema = eventSchema(LlmResponseDataSchema, z.literal("llm.response"));
/** Inferred type of {@link LlmResponseEventSchema}. */
export type LlmResponseEvent = z.infer<typeof LlmResponseEventSchema>;

/* ── Discriminated union ── */

/** Zod schema for the KnownRun event. */
export const KnownRunEventSchema = z.discriminatedUnion("type", [
  RunStartedEventSchema,
  StepStartedEventSchema,
  TokenStreamedEventSchema,
  ThinkingStartedEventSchema,
  ThinkingContentEventSchema,
  ThinkingCompletedEventSchema,
  ContextCompressedEventSchema,
  TokenCountedEventSchema,
  ModelCostEventSchema,
  ToolInvokedEventSchema,
  ToolCompletedEventSchema,
  ToolFailedEventSchema,
  ToolCancelledEventSchema,
  ToolSelfCorrectingEventSchema,
  StepCompletedEventSchema,
  StepFailedEventSchema,
  RunCompletedEventSchema,
  PermissionRequestedEventSchema,
  PermissionRepliedEventSchema,
  QuestionRequestedEventSchema,
  QuestionRepliedEventSchema,
  ElicitationRequestedEventSchema,
  ElicitationRepliedEventSchema,
  PlanRequestedEventSchema,
  PlanRepliedEventSchema,
  StepTypeChangedEventSchema,
  TurnStartedEventSchema,
  TurnEndEventSchema,
  AgentHandoffEventSchema,
  LlmRetryEventSchema,
  LlmRetryStartedEventSchema,
  LlmFailoverEventSchema,
  ApprovalAskedEventSchema,
  ApprovalDecidedEventSchema,
  TodoUpdatedEventSchema,
  UiSurfaceEventSchema,
  RequestHeaderEventSchema,
  RequestContextEventSchema,
  LlmRequestEventSchema,
  LlmResponseEventSchema,
  BlockedOnUserEventSchema,
]);
/** Inferred type of {@link KnownRunEventSchema}. */
export type KnownRunEvent = z.infer<typeof KnownRunEventSchema>;

/* ── Runtime parser ── */

/** Parse unknown data as a KnownRunEvent. Throws ZodError on mismatch. */
/** Inferred type of {@link parseRunEventSchema}. */
export function parseRunEvent(data: unknown): KnownRunEvent {
  return KnownRunEventSchema.parse(data);
}

/** Safe parse — returns { success, data } or { success, error } */
/** Inferred type of {@link safeParseRunEventSchema}. */
export function safeParseRunEvent(data: unknown) {
  return KnownRunEventSchema.safeParse(data);
}
