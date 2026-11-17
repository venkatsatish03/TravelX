import { AppError } from '../../shared/contracts/errors.js';

export type ContentIssueKind = 'phone' | 'email' | 'url';

export interface ContentIssue {
  field: string;
  kind: ContentIssueKind;
}

export const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
export const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.(?:com|in|net|org|io|co|app|info|me|xyz|link|ly)\b(?:\/\S*)?/gi;
export const PHONE_RE = /(?<![\dA-Z])\+?\d(?:[\s-]?\d){9,12}(?![\dA-Z])/gi;

export function issuesIn(field: string, text: string): ContentIssue[] {
  const withoutEmails = text.replace(EMAIL_RE, ' ');
  const issues: ContentIssue[] = [];
  if (new RegExp(PHONE_RE.source, 'i').test(text)) issues.push({ field, kind: 'phone' });
  if (withoutEmails !== text) issues.push({ field, kind: 'email' });
  if (new RegExp(URL_RE.source, 'i').test(withoutEmails)) issues.push({ field, kind: 'url' });
  return issues;
}

export function scanContent(fields: Record<string, string | string[] | null | undefined>): ContentIssue[] {
  return Object.entries(fields).flatMap(([name, value]) => {
    if (value === null || value === undefined) return [];
    if (Array.isArray(value)) return value.flatMap((text, i) => issuesIn(`${name}[${i}]`, text));
    return issuesIn(name, value);
  });
}

export function assertCleanContent(fields: Record<string, string | string[] | null | undefined>): void {
  const issues = scanContent(fields);
  if (issues.length) throw new AppError('CONTENT_REJECTED', 'Remove phone numbers, emails and links before publishing', { issues });
}
