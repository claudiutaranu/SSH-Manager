import { z } from 'zod';

import { HOST_ICONS } from '@shared/host-icons.js';

export const usernameSchema = z
  .string()
  .trim()
  .regex(/^[^\s\p{Cc}-][^\s\p{Cc}]*$/u, 'Invalid username')
  .max(255);

/** One flat shape for the form and for IPC, so both sides validate with the same rules. */
export const hostInputSchema = z
  .strictObject({
    id: z.uuid().nullable(),
    label: z.string().trim().min(1, 'Enter a name').max(200),
    hostname: z
      .string()
      .trim()
      .regex(/^[^\s\p{Cc}-][^\s\p{Cc}]*$/u, 'Invalid address')
      .max(255),
    port: z.int('Invalid port').min(1, 'Invalid port').max(65_535, 'Invalid port'),
    username: usernameSchema,
    icon: z.enum(HOST_ICONS),
    /** Empty means "no group". */
    groupId: z.uuid().or(z.literal('')),
    authentication: z.enum(['password', 'key', 'agent']),
    /** Empty while editing means "keep the saved password". */
    password: z.string(),
    keyId: z.string(),
  })
  .superRefine((input, context) => {
    if (input.authentication === 'password' && input.id === null && input.password === '') {
      context.addIssue({ code: 'custom', path: ['password'], message: 'Enter the password' });
    }
    if (input.authentication === 'key' && input.keyId === '') {
      context.addIssue({ code: 'custom', path: ['keyId'], message: 'Choose a key' });
    }
  });

export const keyInputSchema = z.strictObject({
  label: z.string().trim().min(1, 'Enter a name').max(200),
  privateKey: z.string().trim().min(1, 'Paste the private key'),
  passphrase: z.string(),
});

export const labelSchema = z.string().trim().min(1).max(200);

export type HostInput = z.infer<typeof hostInputSchema>;
export type KeyInput = z.infer<typeof keyInputSchema>;
