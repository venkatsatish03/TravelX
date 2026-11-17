import type { Model } from 'mongoose';

export interface Rejected {
  id: string | null;
  index: number;
  reason: string;
}

export interface BatchAck {
  accepted: string[];
  duplicates: string[];
  rejected: Rejected[];
}

interface WriteErrorLike {
  index?: number;
  code?: number;
  err?: { index?: number; code?: number };
}

function writeErrorsOf(err: unknown): WriteErrorLike[] {
  const list = (err as { writeErrors?: WriteErrorLike[] | WriteErrorLike } | null)?.writeErrors;
  if (!list) return [];
  return Array.isArray(list) ? list : [list];
}

export function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

export async function insertNew<T>(model: Model<T>, docs: object[]): Promise<Set<number>> {
  const duplicates = new Set<number>();
  if (!docs.length) return duplicates;
  try {
    await model.insertMany(docs, { ordered: false });
  } catch (err) {
    const writeErrors = writeErrorsOf(err);
    const codeOf = (e: WriteErrorLike) => e.code ?? e.err?.code;
    if (!writeErrors.length || writeErrors.some((e) => codeOf(e) !== 11000)) throw err;
    for (const e of writeErrors) duplicates.add(e.index ?? e.err?.index ?? -1);
  }
  return duplicates;
}
