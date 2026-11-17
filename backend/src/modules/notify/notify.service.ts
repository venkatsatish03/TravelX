import { isDuplicateKeyError } from '../../shared/batch.js';
import { logger } from '../../shared/logger.js';
import { User } from '../../shared/models.js';
import { PermanentJobError, enqueueSms, type JobAttempt, type SmsJob } from '../../shared/queues.js';
import type { ICheckIn } from '../checkins/checkins.model.js';
import { CircleMember } from '../circle/circle.model.js';
import { hasConsent } from '../consent/consent.service.js';
import { LocationPoint } from '../location/location.model.js';
import type { ITrip } from '../trips/trips.model.js';
import { Notification, type CheckInAlertParams } from './notify.model.js';
import { checkInAlertText, istStamp, kindLabel, mapsLink } from './notify.templates.js';
import { SmsError, sendSms, smsConfigured } from './sms.js';
import { now as clockNow } from '../../shared/clock.js';

async function lastKnown(trip: ITrip, checkIn: ICheckIn): Promise<{ lat: number; lng: number } | null> {
  if (typeof checkIn.lat === 'number' && typeof checkIn.lng === 'number') return { lat: checkIn.lat, lng: checkIn.lng };
  const point = await LocationPoint.findOne({ tripId: trip._id, userId: checkIn.userId }).sort({ capturedAt: -1 }).exec();
  return point ? { lat: point.lat, lng: point.lng } : null;
}

export async function alertCircle(trip: ITrip, checkIn: ICheckIn): Promise<number> {
  const travellerId = String(checkIn.userId);
  const members = await CircleMember.find({ tripId: trip._id, inviteStatus: 'accepted', userId: { $nin: [null, checkIn.userId] } }).exec();
  const recipients = (await Promise.all(members.map(async (m) => ((await hasConsent(String(m.userId), 'sms_alerts')) ? m : null)))).filter((m) => m !== null);
  if (!recipients.length) return 0;

  const [traveller, sharesLocation, where] = await Promise.all([User.findById(travellerId, { name: 1 }).exec(), hasConsent(travellerId, 'family_sharing'), lastKnown(trip, checkIn)]);
  const base = { name: traveller?.name ?? 'A traveller', kind: kindLabel(checkIn.kind), at: istStamp(checkIn.capturedAt) };

  let queued = 0;
  for (const member of recipients) {
    const params: CheckInAlertParams = { ...base, mapsLink: where && sharesLocation && member.canSeeLocation ? mapsLink(where.lat, where.lng) : null };
    try {
      const n = await Notification.create({
        channel: 'sms',
        to: member.phone,
        template: 'checkin_alert',
        params,
        dedupeKey: `checkin:${String(checkIn._id)}:${String(member._id)}`,
        tripId: trip._id,
        checkInId: checkIn._id,
        recipientUserId: member.userId,
      });
      await enqueueSms({ notificationId: String(n._id) });
      queued += 1;
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
    }
  }
  return queued;
}

export async function processSmsNotification(job: SmsJob, attempt: JobAttempt): Promise<void> {
  const n = await Notification.findById(job.notificationId).exec();
  if (!n || n.status !== 'queued') return;

  if (!smsConfigured()) {
    n.status = 'skipped';
    n.error = 'sms_not_configured';
    await n.save();
    logger.warn({ notificationId: String(n._id), event: 'sms_not_configured' }, 'sms_not_configured');
    return;
  }

  n.attempts = attempt.attempt;
  try {
    const sent = await sendSms(n.to, checkInAlertText(n.params));
    n.status = 'sent';
    n.providerId = sent.sid;
    n.sentAt = clockNow();
    n.error = null;
    await n.save();
  } catch (err) {
    const smsErr = err instanceof SmsError ? err : new SmsError('sms_send_failed', true);
    n.error = smsErr.code;
    const lastTry = !smsErr.retryable || attempt.attempt >= attempt.maxAttempts;
    if (lastTry) n.status = 'failed';
    await n.save();
    logger.warn({ notificationId: String(n._id), error: smsErr.code, attempt: attempt.attempt }, 'sms send failed');
    if (!lastTry) throw smsErr;
    if (!smsErr.retryable) throw new PermanentJobError(smsErr.code);
  }
}
