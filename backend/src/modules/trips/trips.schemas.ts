import { z } from 'zod';

export const TripParams = z.object({ id: z.string().min(1) });

export const OptionsParams = z.object({ id: z.string().min(1), mode: z.enum(['train', 'flight', 'bus']) });

export const DeleteTripBody = z.object({ unpublish: z.boolean().optional() });
