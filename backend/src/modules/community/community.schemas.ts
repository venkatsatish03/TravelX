import { z } from 'zod';
import { CommunityGroup, Experience, Season } from '../../shared/contracts/community.js';

export const CommunityParams = z.object({ cid: z.string().min(1) });

const tag = z.string().trim().toLowerCase().min(1).max(40);
const uniqueTags = z.array(tag).max(20).transform((tags) => [...new Set(tags)]);

export const CommunityPatch = z
  .object({
    title: z.string().trim().min(3).max(120).optional(),
    tips: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    interests: uniqueTags.optional(),
    accessibility: z.string().trim().max(500).nullable().optional(),
    visibility: z.enum(['public', 'unlisted']).optional(),
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'Send at least one field to change' });
export type CommunityPatch = z.infer<typeof CommunityPatch>;

const days = z.coerce.number().int().min(1).max(60);

export const SearchQuery = z
  .object({
    destination: z.string().trim().min(1).max(80).optional(),
    minDays: days.optional(),
    maxDays: days.optional(),
    maxBudget: z.coerce.number().int().positive().optional(),
    transport: z.enum(['road', 'train', 'flight']).optional(),
    group: CommunityGroup.optional(),
    style: tag.optional(),
    interest: tag.optional(),
    season: Season.optional(),
    experience: Experience.optional(),
    q: z.string().trim().min(1).max(100).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine((q) => q.minDays === undefined || q.maxDays === undefined || q.minDays <= q.maxDays, { message: 'minDays must not exceed maxDays', path: ['minDays'] });
export type SearchQuery = z.infer<typeof SearchQuery>;

export const CloneBody = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  travellers: z.number().int().min(1).max(12),
  budgetPerPerson: z.number().int().positive().nullable().optional(),
  origin: z.string().trim().min(2).max(120),
});
export type CloneBody = z.infer<typeof CloneBody>;

export const PublishBody = z.object({ showAuthorName: z.boolean().optional() }).strict().default({});
