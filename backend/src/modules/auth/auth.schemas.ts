import { z } from 'zod';
import { PhoneInput } from '../../shared/contracts/phone.js';

export const DemoLoginBody = z.object({ phone: PhoneInput });
export type DemoLoginBody = z.infer<typeof DemoLoginBody>;
