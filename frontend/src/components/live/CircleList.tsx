import type { ReactNode } from 'react';
import { Alert, Linking, Pressable, View } from 'react-native';
import type { CircleView, TripListItem } from '../../api/client';
import type { LocationSharingView } from '../../api/types';
import { sharingStatus } from '../../lib/sharingText';
import { showInviteCode } from '../../lib/circleInvite';
import { initialsOf, isFullMember } from '../../lib/circle';
import { useFamilyStore } from '../../store/family';
import { colors, tint } from '../../theme';
import { Icon, type IconName } from '../Icon';
import { T } from '../T';
import { StatusLine, useTravellerStatus } from './PresenceBadge';

interface Props {
  trip: TripListItem;
  circle: CircleView | null;
  sharing: LocationSharingView | null;
  myUserId: string | null;
  myEmail?: string | null;
}

function RowButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, flexShrink: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? colors.surface2 : colors.bg, borderWidth: 1, borderColor: colors.line })}
    >
      <Icon name={icon} color={colors.marigold} size={15} />
    </Pressable>
  );
}

function Person({ name, me, sub, subColor, tag, fallback, badge, children }: { name: string; me?: boolean; sub: string; subColor?: string; tag?: string; fallback?: string | null; badge?: ReactNode; children?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
      <View style={{ width: 40, height: 40, borderRadius: 20, flexShrink: 0, backgroundColor: tint(colors.marigold, 0.14), alignItems: 'center', justifyContent: 'center' }}>
        <T w="b8" size={13} color={colors.marigold} numberOfLines={1}>
          {initialsOf(name, fallback)}
        </T>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <T w="b8" size={14} color={colors.ink} numberOfLines={1} style={{ flexShrink: 1 }}>
            {me ? `${name} (you)` : name}
          </T>
          {tag ? (
            <View style={{ backgroundColor: colors.surface2, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1, flexShrink: 0 }}>
              <T w="b7" size={10} color={colors.inkMuted} upper numberOfLines={1}>
                {tag}
              </T>
            </View>
          ) : null}
        </View>
        {badge}
        {sub ? (
          <T size={12} color={subColor ?? colors.muted} numberOfLines={2}>
            {sub}
          </T>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** Another traveller: presence first (dot + Online / Away / Offline), the location time underneath. */
function TravellerRow({ tripId, traveller: t }: { tripId: string; traveller: CircleView['travellers'][number] }) {
  const status = useTravellerStatus(tripId, t.userId, t.name, t.presence);
  return (
    <Person name={t.name} sub={status?.detail ?? ''} badge={status ? <StatusLine status={status} showDetail={false} /> : null}>
      {t.phone ? <RowButton icon="phone" label={`Call ${t.name}`} onPress={() => call(t.phone)} /> : null}
    </Person>
  );
}

const call = (phone: string) => void Linking.openURL(`tel:${phone}`).catch(() => undefined);

export function CircleList({ trip, circle, sharing, myUserId, myEmail }: Props) {
  const owner = trip.role === 'traveller';

  if (!circle) {
    return (
      <T size={12.5} color={colors.muted}>
        Circle not loaded yet.
      </T>
    );
  }

  const members = circle.members.filter((m) => !isFullMember(m) || m.inviteStatus !== 'removed');

  const confirmRemove = (memberId: string, name: string) =>
    Alert.alert(`Remove ${name}?`, `${name} will stop following this trip.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void useFamilyStore
            .getState()
            .remove(trip.id, memberId)
            .catch((e: unknown) => Alert.alert('Could not remove', e instanceof Error ? e.message : 'Try again.')),
      },
    ]);

  return (
    <View>
      <T w="b8" size={11.5} color={colors.muted} upper>
        Travelling
      </T>
      {circle.travellers.map((t) => {
        const me = t.userId === myUserId;
        if (!me) return <TravellerRow key={t.userId} tripId={trip.id} traveller={t} />;
        const status = sharingStatus(sharing, t.userId, t.name, me);
        return <Person key={t.userId} name={t.name} me fallback={myEmail} sub={status.text} subColor={status.on ? colors.mint : undefined} />;
      })}

      <T w="b8" size={11.5} color={colors.muted} upper style={{ marginTop: 10 }}>
        {`Circle (${members.length})`}
      </T>
      {members.length === 0 ? (
        <T size={12.5} color={colors.muted} style={{ paddingVertical: 8 }}>
          {owner ? 'No one follows this trip yet. Invite family so they can see your journey.' : 'No other members.'}
        </T>
      ) : null}
      {members.map((m, i) => {
        if (!isFullMember(m)) return <Person key={`${m.name}-${i}`} name={m.name} sub="Follows this trip" tag={m.role} />;
        const me = m.userId !== null && m.userId === myUserId;
        const sub = m.inviteStatus === 'accepted' ? 'Following · sees stage and booking status' : 'Invited, hasn’t joined yet';
        return (
          <Person key={m.id} name={m.name} me={me} sub={sub} tag={m.role}>
            {owner && m.inviteCode ? <RowButton icon="message" label={`Invite code for ${m.name}`} onPress={() => showInviteCode(m, m.inviteCode!)} /> : null}
            {owner && m.phone ? <RowButton icon="phone" label={`Call ${m.name}`} onPress={() => call(m.phone)} /> : null}
            {owner ? <RowButton icon="trash" label={`Remove ${m.name}`} onPress={() => confirmRemove(m.id, m.name)} /> : null}
          </Person>
        );
      })}
    </View>
  );
}
