export interface ReplyTurn {
  question: string;
  answer: string;
}

export const MAX_MESSAGE_CHARS = 2000;

const turnText = (t: ReplyTurn) => `Tavira asked: ${t.question}\nMy answer: ${t.answer}`;

export function replyMessage(request: string, turns: ReplyTurn[], max = MAX_MESSAGE_CHARS): string {
  const head = request.trim();
  const kept = [...turns];
  const build = () => [head, ...kept.map(turnText)].join('\n\n');
  while (kept.length > 1 && build().length > max) kept.shift();
  const out = build();
  if (out.length <= max) return out;
  const tail = kept.map(turnText).join('\n\n');
  const room = Math.max(0, max - tail.length - 3);
  return `${head.slice(0, room)}…\n\n${tail}`.slice(0, max);
}
