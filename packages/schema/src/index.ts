// @vinhnt-sdk/schema
// Core types and contracts for vinhnt-sdk

/**
 * Branded ID types for type safety.
 * 
 * @example
 * ```typescript
 * import { RunId, SessionId } from "@vinhnt-sdk/schema";
 * 
 * const runId: RunId = "run_123" as RunId;
 * const sessionId: SessionId = "session_456" as SessionId;
 * ```
 */

// === Branded IDs ===

/**
 * Branded ID types for type-safe identifiers.
 */
export type {
  BrandedId, RunId, SessionId, AgentId, TraceId, RequestId, ToolCallId, MessageId, WorkspaceId, EnvironmentId, FilePatchId, ModelId,
} from "./contracts/index.js";

/**
 * Type guards for branded IDs.
 * 
 * @example
 * ```typescript
 * import { isAgentId } from "@vinhnt-sdk/schema";
 * 
 * if (isAgentId(id)) {
 *   // id is safely typed as AgentId
 * }
 * ```
 */
export { isAgentId, isRunId, isSessionId, isMessageId, isTraceId, isRequestId, isWorkspaceId, isModelId, assertAgentId, assertRunId, assertSessionId, assertModelId } from "./contracts/index.js";

/**
 * Event system for run lifecycle events.
 * 
 * Events are used to track and monitor agent execution.
 */
// === Events ===

/**
 * Run event types and data structures.
 */
export type {
  RunEvent, KnownRunEvent,
  RunStartedData, StepStartedData, TokenStreamedData,
  ThinkingStartedData, ThinkingContentData, ThinkingCompletedData,
  ContextCompressedData, TokenCountedData,
  ToolInvokedData, ToolCompletedData, ToolFailedData, ToolCancelledData, ToolSelfCorrectingData,
  StepCompletedData, StepFailedData, RunCompletedData,
  PermissionRequestedData, PermissionRepliedData, StepTypeChangedData,
  TurnStartedData, TurnEndedData, AgentHandoffData,
  LlmCallPhase,
  LlmRetryData, LlmRetryStartedData, LlmFailoverData,
  ApprovalAskedData, ApprovalDecidedData,
  TodoItem, TodoUpdatedData,
  QuestionOption, QuestionItem, QuestionRequestedData, QuestionAnswer, QuestionRepliedData,
  ElicitationMode, ElicitationFieldSchema, ElicitationRequestedSchema,
  ElicitationRequestedData, ElicitationRepliedData,
  PlanApprovalStep, PlanRequestedData, PlanRepliedData,
  UiSurfaceTone, UiSurfaceComponent, UiSurface, UiSurfaceData,
  // Snapshot types
  LlmSnapshotMessage, LlmSnapshotToolDef, LlmSnapshotSelection,
  LlmRequestData, LlmResponseData,
} from "./contracts/index.js";

/**
 * Stable RespondToModel tool-failure envelope (P1-4).
 */
export { formatToolFailure, isToolFailureEnvelope, TOOL_FAILURE_HINTS } from "./contracts/index.js";
export type { ToolFailureResult, ToolSuccessResult } from "./contracts/index.js";

/**
 * Agent event types for all agent lifecycle events.
 * 
 * @example
 * ```typescript
 * import { AgentEvent } from "@vinhnt-sdk/schema";
 * 
 * function handleEvent(event: AgentEvent) {
 *   switch (event.type) {
 *     case "agent.started":
 *       console.log(`Agent started: ${event.prompt}`);
 *       break;
 *     case "agent.error":
 *       console.log(`Agent error: ${event.error}`);
 *       break;
 *     case "agent.completed":
 *       console.log(`Agent completed: ${event.status}`);
 *       break;
 *   }
 * }
 * ```
 */
export type {
  AgentEvent,
  AgentEventBase,
  AgentStartedEvent,
  AgentCompletedEvent,
  AgentErrorEvent,
} from "./contracts/index.js";

/**
 * Error classes for the SDK.
 * 
 * All errors extend VntError and include error codes and retryable flags.
 * 
 * @example
 * ```typescript
 * import { VntError, ToolInputError } from "@vinhnt-sdk/schema";
 * 
 * try {
 *   throw new ToolInputError("Invalid input", { toolId: "my_tool" });
 * } catch (e) {
 *   if (e instanceof ToolInputError) {
 *     console.log(e.code); // "tool_input_error"
 *     console.log(e.retryable); // false
 *   }
 * }
 * ```
 */

// === Error classes ===

/**
 * Base error class for all SDK errors.
 * Typed kernel-level failures carry a {@link KernelErrorCode}.
 */
export {
  VntError,
  AgentNotFoundError, AgentValidationError, AgentPermissionDenied,
  ToolNotFoundError, ToolExecutionError, ToolPermissionDenied,
  RunNotFoundError, RunAbortedError, RunTimeoutError,
  KernelError,
  CircuitBreakerOpenError, ToolInputError,
  PermissionDeniedError, ValidationError, TimeoutError,
  NetworkError, RateLimitError, AuthenticationError,
  ConfigurationError, PluginError,
} from "./contracts/index.js";

/**
 * Error context + typed kernel failure codes.
 */
export type { VntErrorCtx, KernelErrorCode } from "./contracts/index.js";

/**
 * Core types for the SDK.
 * 
 * These types define the data structures used throughout the SDK.
 */

// === Core types ===

/**
 * Core types for runs, sessions, agents, and more.
 */
export type { RunStatus, RequestContext, SubAgentExecution, Result, Session, Message, MessageTokens, SessionStats, AgentProfile, AgentConfig, AgentPermissions, AgentMode, AgentBehaviourMode, AgentCapabilities, AgentRule, AgentRuleset, MemoryEntry, SkillManifest, SkillDefinition, SkillSource, SkillSourceType, SkillPermission, SkillPermissionValue, ChatMessage, ChatMessageRole, ContentPart, MessageContentPart, CompressionSummary, ApprovalRequest, ConversationCompactor, ModelProvider, PromptAssembly, SessionStore, MessageSeqUpdates, AddMessageOptions, ToolDefinitionLike, ToolCall, ToolCallResult, PermissionRequest, PermissionReply, ApprovalReply, SavedApproval, ModelCallMetadata, ModelRequest, ModelResponse, ModelStreamEvent, ModelUsage, ModelPricing, ModelCapabilities, ModelRegistry, RunEventSnapshot, RunEventListener, SessionUpdates, RunEventStore, SessionNode, SessionTreeSnapshot, SessionTreeEvent, TokenLogprob, TopLogprob, Logprobs, ResponseFormat, ResponseFormatJsonSchema, ToolChoice, WireToolChoice, StreamOptions, StreamingToolCallState, JsonSchema, SessionTreeEventType, ApprovalCategory, ApprovalStatus, ApprovalContext, PolicyEffect, SkillMode, PromptTier, AgentStepType, SessionProjection, RunProjection, ProviderCost, TurnSnapshot, LlmFailure, LlmFailureKind } from "./types/index.js";

export { getTextContent, toWireToolChoice } from "./types/index.js";
export { COMPACTION_SUMMARY_PREFIX } from "./types/index.js";
export { approximateTokens, approximateTokensFromCharCount } from "./token-utils.js";
export { setLogger, setLogLevel, getLogger } from "./logger.js";
export type { Logger, LogLevel } from "./logger.js";

// === Adapters (interface-only; conversion functions live in provider packages) ===

/**
 * OpenAI Chat Completion wire-format types. Conversion functions
 * (fromOpenAI, toOpenAI, ...) are provided by
 * `@vinhnt-sdk/provider-openai-compatible`.
 * @internal
 */
export type {
  OpenAIMessage,
  OpenAIContentPart,
  OpenAIToolCall,
  OpenAIResponse,
  OpenAIChoice,
  OpenAIUsage,
  OpenAIStreamChunk,
  OpenAIStreamChoice,
  OpenAIStreamToolCallDelta,
  OpenAIErrorResponse,
} from "./types/index.js";

/**
 * Utility constants and functions.
 * @internal
 */
export {
  APPROVAL_CATEGORY_LABELS, AGENT_STEP_LABELS, inferStepType,
  ok, fail,
} from "./types/index.js";

/**
 * The event system (event definitions, registry, and event bus) lives in
 * `@vinhnt-sdk/event`. This package provides the shared data contracts that
 * event payloads validate against (see the run-event schemas below).
 * @internal
 */

// === Schema versioning ===

/**
 * Contract schemas for validation (Zod schemas used by other packages).
 */
export {
  AgentConfigSchema, RequestContextSchema, SubAgentExecutionSchema, RunStatusSchema,
  PromptAssemblySchema, CompressionSummarySchema,
  AgentProfileSchema, AgentCapabilitiesSchema,
  AgentPermissionsSchema, AgentModeSchema, AgentBehaviourModeSchema,
  AgentRuleSchema, AgentRulesetSchema,
  MessageTokensSchema, MessageSchema, SessionSchema,
  ToolCallSchema, ContentPartSchema,
} from "./contracts/schema/index.js";

/**
 * Run-event payload schemas consumed by `@vinhnt-sdk/event` built-in event
 * definitions for runtime validation.
 */
export {
  RunStartedDataSchema, RunCompletedDataSchema, StepStartedDataSchema,
  StepCompletedDataSchema, StepFailedDataSchema, ToolInvokedDataSchema,
  ToolCompletedDataSchema, ToolFailedDataSchema, ToolCancelledDataSchema, ToolSelfCorrectingDataSchema,
  StepTypeChangedDataSchema, TokenStreamedDataSchema, TokenCountedDataSchema,
  ThinkingStartedDataSchema, ThinkingContentDataSchema, ThinkingCompletedDataSchema,
  ModelCostDataSchema, PermissionRequestedDataSchema, PermissionRepliedDataSchema,
  ContextCompressedDataSchema,
  TurnStartedDataSchema, TurnEndedDataSchema, AgentHandoffDataSchema,
  LlmRetryDataSchema, LlmRetryStartedDataSchema, LlmFailoverDataSchema,
  ApprovalAskedDataSchema, ApprovalDecidedDataSchema,
  TodoItemSchema, TodoUpdatedDataSchema,
  QuestionOptionSchema, QuestionItemSchema, QuestionRequestedDataSchema,
  QuestionAnswerSchema, QuestionRepliedDataSchema,
  ElicitationModeSchema, ElicitationFieldSchemaSchema, ElicitationRequestedSchemaSchema,
  ElicitationRequestedDataSchema, ElicitationRepliedDataSchema,
  PlanApprovalStepSchema, PlanRequestedDataSchema, PlanDecisionSchema, PlanRepliedDataSchema,
  UiSurfaceToneSchema, UiSurfaceComponentSchema, UiSurfaceSchema, UiSurfaceDataSchema,
  UiSurfaceEventSchema,
  KnownRunEventSchema, parseRunEvent, safeParseRunEvent,
  // Snapshot schemas
  LlmSnapshotMessageSchema, LlmSnapshotToolDefSchema, LlmSnapshotSelectionSchema,
  LlmRequestDataSchema, LlmResponseDataSchema,
} from "./contracts/schema/index.js";

/**
 * Error utilities for structured error handling.
 * @internal
 */
export {
  SdkError, isSdkError, hasErrorCode, errorChain,
  isContextWindowExceededError, isQuotaExceededError, isAuthError, classifyError,
} from "./errors/index.js";

/**
 * Schema versioning utilities.
 * @internal
 */
export { SchemaVersionedBaseSchema, versionedSchema, deprecated } from "./versioned.js";

/**
 * Schema versioning types.
 * @internal
 */
export type { SchemaVersionedBase, VersionedSchemaOptions } from "./versioned.js";

/**
 * Utility functions.
 * @internal
 */

// === Utilities ===

/**
 * Wildcard pattern matching utility.
 * @internal
 */
export { wildcardMatch } from "./wildcard.js";

/**
 * JSON-RPC 2.0 types (shared between MCP and LSP)
 * @internal
 */
export type { JsonRpcMessage, JsonRpcRequest, JsonRpcResponse, JsonRpcError, JsonRpcNotification } from "./contracts/json-rpc.js";
