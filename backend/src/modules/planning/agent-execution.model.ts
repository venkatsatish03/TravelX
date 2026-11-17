import { Schema, model, type Document, type Types } from 'mongoose';
import { now as clockNow, currentTime } from '../../shared/clock.js';

export type AgentName = string;

export type ExecutionStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'awaiting_input'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'timeout';

export type StepKind =
  | 'tool_call'
  | 'llm_inference'
  | 'approval_gate'
  | 'decision'
  | 'error';

export interface IStepSource {
  name:        string;
  retrievedAt: string;
}

export interface IAgentStep {
  stepIndex:   number;
  kind:        StepKind;
  label:       string;
  toolName?:   string;
  agent?:      string;
  durationMs:  number;
  sources:     IStepSource[];
  tokensUsed?: number;
  error?:      string;
  startedAt:   Date;
  endedAt?:    Date;
}

export interface IHealSignal {
  stageId:    string;
  kind:       'delay' | 'cancel' | 'running_late' | 'weather';
  minutes?:   number;
  source:     'checkin' | 'location' | 'live_status' | 'simulated';
  detectedAt: string;
}

export interface IReplanChange {
  stageId: string;
  action:  'alternative' | 'remove' | 'heal';
  hint?:   string;
  /** heal only */
  signal?: IHealSignal;
  reason?: string;
  /** heal only: the cause in the traveller's words, the start of the heal summary. */
  cause?: string;
  signalId?: string;
  /** heal only: an on-board stage whose end the backend moves by `minutes` before the agent sees the journey. */
  shift?:  { stageId: string; minutes: number } | null;
}

export interface IAgentExecution extends Document {
  requestId:    string;
  userId:       Types.ObjectId;
  tripId?:      Types.ObjectId;
  agent:        AgentName;
  status:       ExecutionStatus;
  goal:         string;
  mode:         'plan' | 'replan';
  change?:      IReplanChange | null;
  question?:    string | null;
  /** One-tap answers to `question` ("Tomorrow", "This weekend"). */
  suggestions?: string[];
  steps:        IAgentStep[];
  promptTokens?:      number;
  completionTokens?:  number;
  totalCostUsd?:      number;
  errorMessage?:      string;
  warnings:     string[];
  startedAt:    Date;
  finishedAt?:  Date;
  createdAt:    Date;
  updatedAt:    Date;
}

const StepSourceSchema = new Schema<IStepSource>(
  {
    name:        { type: String, required: true },
    retrievedAt: { type: String, required: true },
  },
  { _id: false },
);

const AgentStepSchema = new Schema<IAgentStep>(
  {
    stepIndex:  { type: Number,  required: true },
    kind: {
      type: String,
      required: true,
      enum: ['tool_call', 'llm_inference', 'approval_gate', 'decision', 'error'] satisfies StepKind[],
    },
    label:      { type: String,  required: true },
    toolName:   { type: String },
    agent:      { type: String },
    durationMs: { type: Number,  default: 0, min: 0 },
    sources:    { type: [StepSourceSchema], default: [] },
    tokensUsed: { type: Number,  min: 0 },
    error:      { type: String },
    startedAt:  { type: Date,    required: true },
    endedAt:    { type: Date },
  },
  { _id: false },
);

const AgentExecutionSchema = new Schema<IAgentExecution>(
  {
    requestId: {
      type:     String,
      required: true,
      trim:     true,
    },
    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
    },
    tripId: {
      type: Schema.Types.ObjectId,
      ref:  'Trip',
    },
    agent: { type: String, required: true, trim: true, default: 'trip_planner_agent' },
    status: {
      type:    String,
      enum:    ['queued', 'running', 'awaiting_approval', 'awaiting_input', 'completed', 'failed', 'cancelled', 'timeout'] satisfies ExecutionStatus[],
      default: 'queued',
    },
    goal:  { type: String, required: true },
    mode:  { type: String, enum: ['plan', 'replan'], default: 'plan' },
    change: {
      type: new Schema<IReplanChange>(
        {
          stageId: { type: String, required: true },
          action:  { type: String, enum: ['alternative', 'remove', 'heal'], required: true },
          hint:    { type: String },
          signal:  { type: Schema.Types.Mixed },
          reason:  { type: String },
          cause:   { type: String },
          signalId: { type: String },
          shift:   { type: Schema.Types.Mixed, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    question: { type: String, default: null },
    suggestions: { type: [String], default: undefined },
    steps: { type: [AgentStepSchema], default: [] },
    promptTokens:     { type: Number, min: 0 },
    completionTokens: { type: Number, min: 0 },
    totalCostUsd:     { type: Number, min: 0 },
    errorMessage:     { type: String },
    warnings:         { type: [String], default: [] },
    startedAt:        { type: Date, default: () => clockNow() },
    finishedAt:       { type: Date },
  },
  {
    timestamps: { currentTime },
    collection: 'agentExecutions',
    // The run and POST /internal/agent-events both save the same execution. Without this, the run's final save
    // after the AI posted a step fails with a VersionError and the execution stays 'running'.
    skipVersioning: { steps: true, warnings: true },
  },
);

AgentExecutionSchema.index({ requestId: 1 }, { unique: true });
AgentExecutionSchema.index({ userId: 1 });
AgentExecutionSchema.index({ tripId: 1, status: 1 });
AgentExecutionSchema.index({ status: 1, startedAt: -1 });

export const AgentExecution = model<IAgentExecution>('AgentExecution', AgentExecutionSchema);

