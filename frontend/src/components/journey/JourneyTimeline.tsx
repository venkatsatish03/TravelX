import { ActivityIndicator, View } from 'react-native';
import type { Journey, JourneyStage } from '../../api/types';
import { bookingSummary, dayIso, freeDays, nextBoardableId, sortStages, timelineItems, userWarnings } from '../../lib/journeyStages';
import { dayOf, headlineTotal } from '../../lib/journeyText';
import type { TripJourney } from '../../store/journey';
import { colors, formatINR, tint } from '../../theme';
import { Icon } from '../Icon';
import { T } from '../T';
import { HealBanner } from './HealBanner';
import { RAIL_COL, StageRow, TIME_COL, type StageHandlers } from './StageRow';

const HIGHLIGHT_WINDOW_MS = 8000;

const travelTime = (min: number) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''} travel` : `${m}m travel`;
};

interface Props {
  journey: Journey;
  state: TripJourney;
  readOnly: boolean;
  handlersFor: (stage: JourneyStage) => StageHandlers;
  onUndo?: () => void;
  onDismissNotice?: () => void;
  onDismissFailure?: () => void;
  onDismissStageNote?: () => void;
  offline?: boolean;
}

export function JourneyTimeline({ journey, state, readOnly, handlersFor, onUndo, onDismissNotice, onDismissFailure, onDismissStageNote, offline = false }: Props) {
  const stages = sortStages(journey.stages);
  const booked = bookingSummary(stages, state.bookings);
  const total = headlineTotal(journey);
  const nextId = readOnly ? null : nextBoardableId(stages);
  const busy = state.pending !== null;
  const stops = stages.filter((s) => s.kind === 'event').length;
  const changed = state.changed;
  const warnings = userWarnings(journey.warnings);
  const items = timelineItems(stages, freeDays(journey.freeDays, journey.warnings));
  const fresh = changed !== null && Date.now() - changed.at < HIGHLIGHT_WINDOW_MS;

  return (
    <View style={{ gap: 8 }}>
      {state.notice && <HealBanner notice={state.notice} onUndo={readOnly ? undefined : onUndo} onDismiss={onDismissNotice} />}

      {state.pending && (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: 18, borderWidth: 1, borderColor: colors.selectedLine, padding: 14 }}>
          <ActivityIndicator color={colors.marigold} />
          <View style={{ flex: 1, gap: 2 }}>
            <T w="b8" size={13.5} color={colors.ink} numberOfLines={2}>
              {state.pending.label}
            </T>
            {state.pending.detail ? (
              <T size={12} color={colors.muted} numberOfLines={2}>
                {state.pending.detail}
              </T>
            ) : null}
          </View>
        </View>
      )}

      {state.failure && (
        <HealBanner notice={{ variant: 'failed', title: state.failure, version: null, at: 0 }} onDismiss={onDismissFailure} />
      )}

      {warnings.map((w) => (
        <View key={w} style={{ flexDirection: 'row', gap: 8, backgroundColor: colors.warnBg, borderRadius: 14, padding: 12 }}>
          <Icon name="warn" color={colors.warnFg} size={16} />
          <T size={12.5} color={colors.warnFg} style={{ flex: 1, lineHeight: 18 }}>
            {w}
          </T>
        </View>
      ))}

      <View style={{ paddingHorizontal: 4, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <T w="d8" size={14.5} color={colors.ink}>
          {`${formatINR(total.amount)}${journey.travellers > 1 ? ` for ${journey.travellers}` : ''}`}
        </T>
        <T size={14} color={colors.muted}>·</T>
        <T size={13.5} color={colors.muted} w="b5">
          {travelTime(journey.totals.travelMin)}
        </T>
        <T size={14} color={colors.muted}>·</T>
        <T size={13.5} color={colors.muted} w="b5">
          {`${stops} ${stops === 1 ? 'stop' : 'stops'}`}
        </T>
        {booked.total > 0 && <BookedSummary booked={booked.booked} total={booked.total} />}
      </View>

      <View style={{ marginTop: 12 }}>
        {items.map((item, index) => {
          const prev = items[index - 1];
          const newDay = index === 0 || prev!.day !== item.day;
          const header = newDay ? <DayHeader label={dayOf(dayIso(item.day))} /> : null;
          if (item.type === 'free') {
            return (
              <View key={`free-${item.day}`}>
                {header}
                <FreeDayRow />
              </View>
            );
          }
          const stage = item.stage;
          const note = state.stageNote?.stageId === stage.id ? state.stageNote.text : null;
          return (
            <View key={stage.id}>
              {header}
              <StageRow
                stage={stage}
                isFirst={index === 0}
                isLast={index === items.length - 1}
                booking={state.bookings[stage.id]}
                readOnly={readOnly}
                busy={busy}
                offline={offline}
                showBoarding={stage.id === nextId}
                highlightAt={fresh && changed.ids.includes(stage.id) ? changed.at : null}
                note={readOnly ? null : note}
                onDismissNote={onDismissStageNote}
                handlers={handlersFor(stage)}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
}

function DayHeader({ label }: { label: string }) {
  return (
    <View style={{ flexDirection: 'row', marginBottom: 12 }}>
      <View style={{ width: TIME_COL }} />
      <View style={{ width: RAIL_COL, alignItems: 'center' }}>
        <View style={{ width: 1.5, height: 16, backgroundColor: colors.sandLine }} />
      </View>
      <View style={{ flex: 1, paddingLeft: 8, justifyContent: 'center' }}>
        <T w="b8" size={13} color={colors.muted} upper style={{ letterSpacing: 0.8 }}>
          {label}
        </T>
      </View>
    </View>
  );
}

function FreeDayRow() {
  return (
    <View style={{ flexDirection: 'row', marginBottom: 16 }}>
      <View style={{ width: TIME_COL }} />
      <View style={{ width: RAIL_COL, alignItems: 'center' }}>
        <View style={{ flex: 1, width: 1.5, backgroundColor: colors.sandLine }} />
      </View>
      <View style={{ flex: 1, paddingLeft: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, paddingVertical: 10, paddingHorizontal: 14 }}>
          <Icon name="sun" color={colors.marigold} size={15} />
          <T w="b7" size={13} color={colors.inkMuted} numberOfLines={1} style={{ flexShrink: 1 }}>
            Free day — explore on your own
          </T>
        </View>
      </View>
    </View>
  );
}

function BookedSummary({ booked, total }: { booked: number; total: number }) {
  const all = booked === total;
  const fg = all ? colors.mint : colors.inkMuted;
  return (
    <View
      accessible
      accessibilityLabel={`${booked} of ${total} booked`}
      style={{
        marginLeft: 'auto',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 12,
        backgroundColor: all ? tint(colors.mint, 0.12) : colors.surface2,
      }}
    >
      <Icon name={all ? 'check' : 'ticket'} color={fg} size={12} strokeWidth={2.4} />
      <T w="b8" size={11.5} color={fg}>
        {`${booked} of ${total} booked`}
      </T>
    </View>
  );
}
