import { ZodError, ZodSchema } from 'zod';
import { ValidationError } from '../errors/agent.error.js';

export function validateSchema<T>(schema: ZodSchema<T>, data: unknown, contextName: string = 'Data'): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const errorDetails = formatZodError(result.error);
    throw new ValidationError(`Validation failed for ${contextName}: ${errorDetails}`, result.error.format());
  }
  return result.data;
}

export function formatZodError(error: ZodError): string {
  return error.errors
    .map(err => `[${err.path.join('.') || 'root'}]: ${err.message}`)
    .join('; ');
}
