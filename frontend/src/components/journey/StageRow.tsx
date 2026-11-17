import { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import type { JourneyStage } from '../../api/types';
import { bookingRefLabel, canChange, canFindAlternative, isOwnWay, isBookable, isBooked, isBoardable, isSightseeing, vehicleOf } from '../../lib/journeyStages';
import { stageIcon, timeOf } from '../../lib/journeyText';
import type { StageBooking as Booking } from '../../store/journey';
import { colors, formatINR, tint } from '../../theme';
import { Icon, type IconName } from '../Icon';
import { T } from '../T';
import { BookingChip, StageStatusChip } from './StageChips';
import { StageBooking } from './StageBooking';

export interface StageHandlers {
  onFindAlternative: () => void;
  onRemove: () => void;
  onRemoveExtra: (extraId: string) => void;
  onBoard: () => void;
  onTookOther: () => void;
  onArrived: () => void;
  onBook: () => Promise<{ ok: boolean; url?: string | null }>;
  onSaveRef: (ref: string) => Promise<boolean>;
  onSimulateDelay?: (minutes: number) => void;
}

interface Props {
  stage: JourneyStage;
  isFirst: boolean;
  isLast: boolean;
  booking: Booking | undefined;
  readOnly: boolean;
  busy: boolean;
  offline?: boolean;
  showBoarding: boolean;
  highlightAt: number | null;
  note?: string | null;
  onDismissNote?: () => void;
  handlers: StageHandlers;
}

/** Timeline column widths, shared with the day headers and free-day rows. */
export const TIME_COL = 52;
export const RAIL_COL = 24;
/** Card border + padding + half a title line: where the dot sits so it lines up with the title. */
const FIRST_LINE_Y = 1 + 16;
const TITLE_LINE = 21;

/** A subtitle is dropped when it only repeats the title ("Arrive in Denpasar" · "Denpasar"). */
export function cleanSubtitle(title: string, subtitle: string | null | undefined): string {
  const sub = (subtitle ?? '').replace(/\s*[·•|]\s*/g, ' · ').replace(/\s+/g, ' ').trim();
  if (!sub) return '';
  const norm = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const t = norm(title);
  const n = norm(sub);
  return !n || t === n || t.includes(n) ? '' : sub;
}

const HIGHLIGHT_HOLD_MS = 1200;
const HIGHLIGHT_FADE_MS = 2600;

function useHighlight(highlightAt: number | null) {
  const glow = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (highlightAt === null) {
      glow.setValue(0);
      return;
    }
    glow.setValue(1);
    const anim = Animated.sequence([
      Animated.delay(HIGHLIGHT_HOLD_MS),
      Animated.timing(glow, { toValue: 0, duration: HIGHLIGHT_FADE_MS, useNativeDriver: true }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [highlightAt, glow]);
  return glow;
}

function BarButton({ label, icon, muted, onPress, disabled, dim }: { label: string; icon: IconName; muted?: boolean; onPress: () => void; disabled: boolean; dim?: boolean }) {
  const fg = disabled || dim ? colors.muted : muted ? colors.inkMuted : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || dim }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        height: 46,
        paddingHorizontal: 10,
        minWidth: 0,
        backgroundColor: pressed ? colors.bg : 'transparent',
      })}
    >
      <Icon name={icon} color={fg} size={14} strokeWidth={2.2} />
      <T w="b7" size={13.5} color={fg} numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </T>
    </Pressable>
  );
}

function SmallButton({ label, onPress, disabled, dim }: { label: string; onPress: () => void; disabled?: boolean; dim?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || dim }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        height: 30,
        paddingHorizontal: 12,
        borderRadius: 15,
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: pressed ? colors.surface2 : colors.surface,
      })}
    >
      <T w="b7" size={12} color={disabled || dim ? colors.muted : colors.ink}>
        {label}
      </T>
    </Pressable>
  );
}

export function StageRow({ stage, isFirst, isLast, booking, readOnly, busy, offline = false, showBoarding, highlightAt, note, onDismissNote, handlers }: Props) {
  const glow = useHighlight(highlightAt);
  const booked = isBooked(booking);
  const changeable = !readOnly && canChange(stage, booking);
  const bookable = isBookable(stage);
  const vehicle = vehicleOf(stage);
  const onBoard = stage.status === 'on_board';
  const sameTime = timeOf(stage.startAt) === timeOf(stage.endAt);
  const extras = stage.extras ?? [];
  const ownWay = isOwnWay(stage);
  const alternative = canFindAlternative(stage);
  const removable = !ownWay;
  const title = ownWay ? 'Your own way · not planned' : stage.title;
  const subtitle = cleanSubtitle(title, ownWay ? (stage.to?.name ? `To ${stage.to.name}` : '') : stage.subtitle);
  const sightseeing = isSightseeing(stage);
  const amount = ownWay ? 0 : stage.amount;

  // The "Sightseeing stop" eyebrow pushes the title down a line; keep time and dot level with the title.
  const headOffset = sightseeing ? 16 : 0;
  const actions: { key: string; label: string; icon: IconName; muted?: boolean; onPress: () => void }[] = [];
  if (changeable && alternative) actions.push({ key: 'alt', label: 'Find alternative', icon: 'refresh', onPress: handlers.onFindAlternative });
  if (changeable && removable) {
    actions.push(
      stage.kind === 'commute'
        ? { key: 'own', label: 'Own way', icon: 'compass', muted: true, onPress: handlers.onRemove }
        : { key: 'remove', label: 'Remove', icon: 'trash', muted: true, onPress: handlers.onRemove },
    );
  }
  const actionRows: (typeof actions)[] = [];
  for (let i = 0; i < actions.length; i += 2) actionRows.push(actions.slice(i, i + 2));

  return (
    <View style={{ flexDirection: 'row', marginBottom: 16 }}>
      <View style={{ width: TIME_COL, paddingTop: FIRST_LINE_Y + headOffset, paddingRight: 4, alignItems: 'flex-start' }}>
        <T w="d8" size={14.5} color={colors.ink} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={{ lineHeight: TITLE_LINE }}>
          {timeOf(stage.startAt)}
        </T>
        {!sameTime && (
          <T w="b5" size={13} color={colors.muted} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={{ marginTop: 1 }}>
            {timeOf(stage.endAt)}
          </T>
        )}
      </View>

      <View style={{ width: RAIL_COL, alignItems: 'center' }}>
        <View style={{ width: isFirst ? 2 : 1.5, height: FIRST_LINE_Y + headOffset + TITLE_LINE / 2 - 5.5, backgroundColor: isFirst ? colors.marigold : colors.sandLine }} />
        {isFirst || onBoard ? (
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.marigold }} />
        ) : (
          <View style={{ width: 11, height: 11, borderRadius: 5.5, borderWidth: 2, borderColor: colors.muted, backgroundColor: colors.bg }} />
        )}
        {!isLast && <View style={{ flex: 1, width: isFirst ? 2 : 1.5, backgroundColor: isFirst ? colors.marigold : colors.sandLine }} />}
      </View>

      <View style={{ flex: 1, paddingLeft: 8 }}>
        <View style={{ backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' }}>
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { opacity: glow, borderRadius: 20, borderWidth: 1.5, borderColor: colors.selectedLine, backgroundColor: tint(colors.marigold, 0.08) },
            ]}
          />

          <View style={{ padding: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 14,
                  backgroundColor: stage.kind === 'event' ? tint(colors.marigold, 0.14) : colors.surface2,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name={ownWay ? 'compass' : stageIcon(stage)} color={stage.kind === 'event' ? colors.marigold : colors.ink} size={20} strokeWidth={2} />
              </View>

              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                {sightseeing ? (
                  <T w="b8" size={10.5} color={colors.marigold} upper numberOfLines={1} style={{ lineHeight: 14 }}>
                    Sightseeing stop
                  </T>
                ) : null}
                <T w="b8" size={15.5} color={colors.ink} numberOfLines={2} style={{ lineHeight: TITLE_LINE }}>
                  {title}
                </T>
                {subtitle ? (
                  <T w="b5" size={13} color={colors.muted} numberOfLines={1} ellipsizeMode="tail">
                    {subtitle}
                  </T>
                ) : null}
              </View>

              <View style={{ flexShrink: 0, alignItems: 'flex-end', gap: 4, paddingTop: headOffset, maxWidth: '40%' }}>
                {amount != null && (
                  <T w="d8" size={16} color={colors.ink} numberOfLines={1} style={{ lineHeight: TITLE_LINE }}>
                    {formatINR(amount)}
                  </T>
                )}
                {booked || (stage.locked && stage.kind !== 'event') ? (
                  <View accessible accessibilityLabel="Locked" style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                    <Icon name="lock" color={booked ? colors.mint : colors.muted} size={12} strokeWidth={2.2} />
                    {booked ? (
                      <T w="b8" size={10.5} color={colors.mint}>
                        Booked
                      </T>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>

            {(isBoardable(stage) || bookable) && (
              <View style={{ marginTop: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {isBoardable(stage) && <StageStatusChip status={stage.status} />}
                {bookable && <BookingChip booking={booking} refLabel={readOnly ? undefined : bookingRefLabel(stage)} />}
              </View>
            )}

            {extras.map((extra) => (
              <View key={extra.id} style={{ marginTop: 14, backgroundColor: colors.surface2, borderRadius: 14, padding: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <T w="b8" size={14} color={colors.ink} numberOfLines={2} style={{ flex: 1, minWidth: 0 }}>
                    {extra.title}
                  </T>
                  {extra.amount != null ? (
                    <T w="b7" size={12.5} color={colors.ink} style={{ flexShrink: 0 }}>
                      {formatINR(extra.amount)}
                    </T>
                  ) : null}
                  {!readOnly && !booked ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${extra.title}`}
                      accessibilityState={{ disabled: offline }}
                      hitSlop={8}
                      disabled={busy}
                      onPress={() => handlers.onRemoveExtra(extra.id)}
                    >
                      <Icon name="close" color={colors.muted} size={14} strokeWidth={2.2} />
                    </Pressable>
                  ) : null}
                </View>
                <T w="b5" size={12.5} color={colors.inkMuted} style={{ marginTop: 3 }}>
                  {`${extra.kind === 'break' ? 'Break' : extra.kind === 'detour' ? 'Detour' : 'Wait'} · ${extra.durationMin} min`}
                </T>
              </View>
            ))}

            {!readOnly && showBoarding && (
              <View style={{ marginTop: 12, gap: 8 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`I'm on this ${vehicle}`}
                  accessibilityState={{ disabled: offline }}
                  onPress={handlers.onBoard}
                  style={({ pressed }) => ({
                    height: 42,
                    borderRadius: 21,
                    backgroundColor: offline ? colors.surface2 : pressed ? colors.darkBrown : colors.marigold,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 7,
                  })}
                >
                  <Icon name="check" color={offline ? colors.muted : colors.onMarigold} size={15} strokeWidth={2.5} />
                  <T w="b8" size={13.5} color={offline ? colors.muted : colors.onMarigold}>
                    {`I'm on this ${vehicle}`}
                  </T>
                </Pressable>
                <Pressable accessibilityRole="link" accessibilityLabel={`I took a different ${vehicle}`} hitSlop={6} onPress={handlers.onTookOther} style={{ alignSelf: 'center' }}>
                  <T w="b7" size={12.5} color={colors.inkMuted} style={{ textDecorationLine: 'underline' }}>
                    {`I took a different ${vehicle}`}
                  </T>
                </Pressable>
              </View>
            )}

            {!readOnly && onBoard && (
              <View style={{ marginTop: 12, flexDirection: 'row' }}>
                <SmallButton label="I’ve arrived" dim={offline} onPress={handlers.onArrived} />
              </View>
            )}

            {!readOnly && bookable && stage.status !== 'done' && stage.status !== 'took_other' && (
              <StageBooking key={stage.id} stage={stage} booking={booking} offline={offline} onBook={handlers.onBook} onSave={handlers.onSaveRef} />
            )}

            {!readOnly && !offline && handlers.onSimulateDelay && stage.kind === 'transport' && stage.status !== 'done' && (
              <View style={{ marginTop: 12, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <T w="b7" size={11} color={colors.muted} upper>
                  Simulate delay
                </T>
                <SmallButton label="20 min" disabled={busy} onPress={() => handlers.onSimulateDelay?.(20)} />
                <SmallButton label="90 min" disabled={busy} onPress={() => handlers.onSimulateDelay?.(90)} />
              </View>
            )}
          </View>

          {note ? (
            <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: colors.warnBg, paddingHorizontal: 16, paddingVertical: 10 }}>
              <Icon name="warn" color={colors.warnFg} size={14} />
              <T size={12.5} color={colors.warnFg} style={{ flex: 1, lineHeight: 18 }}>
                {note}
              </T>
              {onDismissNote ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={8} onPress={onDismissNote}>
                  <Icon name="close" color={colors.warnFg} size={13} />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {actionRows.map((row, r) => (
            <View key={r} style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: colors.line }}>
              {row.map((a, k) => (
                <View key={a.key} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>
                  {k > 0 ? <View style={{ width: 1, height: 20, backgroundColor: colors.line }} /> : null}
                  <BarButton label={a.label} icon={a.icon} muted={a.muted} disabled={busy} dim={offline} onPress={a.onPress} />
                </View>
              ))}
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
