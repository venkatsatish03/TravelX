const SYSTEM = [/_agent\b/i, /started execution/i, /completed execution/i, /\b[a-z0-9]+_[a-z0-9_]+\b/i, /[{}<>[\]=]/];

export function isUserText(text: string | null | undefined): text is string {
  const t = text?.trim();
  if (!t || t.length < 3 || !/^[A-Za-z]/.test(t)) return false;
  return !SYSTEM.some((re) => re.test(t));
}

export const isUserSentence = (text: string | null | undefined): text is string =>
  isUserText(text) && text.trim().includes(' ');

export function progressLine(step: string | null | undefined, message: string | null | undefined) {
  const title = isUserText(step) ? step.trim() : isUserSentence(message) ? message.trim() : null;
  if (!title) return null;
  const detail = isUserSentence(message) && message.trim() !== title ? message.trim() : undefined;
  return { text: title, detail };
}
