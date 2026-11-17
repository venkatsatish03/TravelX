import { Alert } from 'react-native';
import * as Contacts from 'expo-contacts/legacy';
import * as SMS from 'expo-sms';
import { inviteSms, useFamilyStore } from '../store/family';
import type { CircleMember } from '../api/client';

/** Opens the SMS composer with the invite text for one number. */
export async function sendInviteSms(phone: string, code: string): Promise<void> {
  const text = inviteSms(code);
  if (await SMS.isAvailableAsync()) {
    await SMS.sendSMSAsync([phone], text);
  } else {
    Alert.alert('Invite code', `${text}\n\nSMS isn't available on this device; share the code another way.`);
  }
}

/** Shows a member's 8-character code with an option to text it. */
export function showInviteCode(member: Pick<CircleMember, 'name' | 'phone'>, code: string): void {
  Alert.alert(`Invite code for ${member.name}`, `${code}\n\nThey join in Tavira with this code, signed in with ${member.phone}.`, [
    { text: 'Done', style: 'cancel' },
    { text: 'Send SMS', onPress: () => void sendInviteSms(member.phone, code) },
  ]);
}

/** Pick a contact, invite them to the user's trip circle, then show the code. */
export async function inviteFromContact(): Promise<void> {
  let contact: Contacts.Contact | null;
  try {
    contact = await Contacts.presentContactPickerAsync();
  } catch {
    Alert.alert('Contacts unavailable', 'Allow Tavira to open your contacts to invite family.');
    return;
  }
  if (!contact) return;
  const phone = (contact.phoneNumbers?.[0]?.number || contact.phoneNumbers?.[0]?.digits || '').trim();
  if (!phone) {
    Alert.alert('No phone number', 'Pick a contact with a mobile number.');
    return;
  }
  const name = contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'Family';
  try {
    const member = await useFamilyStore.getState().invite(name, phone);
    showInviteCode(member, member.inviteCode);
  } catch (err) {
    Alert.alert('Could not invite', err instanceof Error ? err.message : 'Try again.');
  }
}
