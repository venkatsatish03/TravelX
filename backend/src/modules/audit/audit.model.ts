import { Schema, model, type Document } from 'mongoose';

export type ToolInvocationResult = 'success' | 'error' | 'timeout' | 'blocked';

export interface IToolInvocation extends Document {
  correlationId:  string;
  tool:           string;
  agentRequestId?: string;

  sanitisedInput:  Record<string, unknown>;
  sanitisedOutput: Record<string, unknown>;
  result:         ToolInvocationResult;
  errorMessage?:  string;
  durationMs:     number;
  retryCount:     number;
  createdAt:      Date;
  updatedAt:      Date;
}

const ToolInvocationSchema = new Schema<IToolInvocation>(
  {
    correlationId: {
      type:     String,
      required: true,
      trim:     true,
    },
    tool: {
      type:     String,
      required: true,
      trim:     true,
    },
    agentRequestId: { type: String },
    sanitisedInput: {
      type:    Schema.Types.Mixed,
      default: {},
    },
    sanitisedOutput: {
      type:    Schema.Types.Mixed,
      default: {},
    },
    result: {
      type:     String,
      required: true,
      enum:     ['success', 'error', 'timeout', 'blocked'] satisfies ToolInvocationResult[],
    },
    errorMessage: { type: String },
    durationMs: {
      type:     Number,
      required: true,
      min:      0,
    },
    retryCount: {
      type:    Number,
      default: 0,
      min:     0,
    },
  },
  {
    timestamps: true,
    collection: 'toolInvocations',
  },
);

ToolInvocationSchema.index({ correlationId: 1 });
ToolInvocationSchema.index({ createdAt: -1 });
ToolInvocationSchema.index({ agentRequestId: 1 });

export const ToolInvocation = model<IToolInvocation>('ToolInvocation', ToolInvocationSchema);

