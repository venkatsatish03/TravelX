import type { Journey, JourneyStage } from '../api/types';
import { formatINR } from '../theme';
import type { IconName } from '../components/Icon';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const timeOf = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

export function stageIcon(stage: JourneyStage): IconName {
  if (stage.kind === 'stay') return 'bed';
  if (stage.kind === 'event') return 'pin';
  if (stage.mode === 'train' || stage.mode === 'metro') return 'train';
  if (stage.mode === 'flight') return 'plane';
  if (stage.mode === 'bus') return 'bus';
  return 'car';
}

export function headlineTotal(journey: Journey) {
  const group = journey.totals.headline === 'group';
  return {
    amount: group ? journey.totals.group : journey.totals.perPerson,
    label: group ? `Total for ${journey.travellers}` : 'Total',
  };
}

const spokenRupees = (amount: number | null) => (amount == null ? 'not priced yet' : `${formatINR(amount).replace('₹', '')} rupees`);

export function readAloudText(journey: Journey): string {
  const total = headlineTotal(journey);
  const lines = [journey.title, `${total.label}: ${spokenRupees(total.amount)}.`];
  journey.stages.forEach((stage, i) => {
    const price = stage.amount == null ? '' : ` ${spokenRupees(stage.amount)}.`;
    lines.push(`Stage ${i + 1}. ${dayOf(stage.startAt)}, ${timeOf(stage.startAt)}. ${stage.title}. ${stage.subtitle}.${price}`);
  });
  return lines.join('\n');
}
