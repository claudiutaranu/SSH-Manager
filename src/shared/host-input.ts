import { z } from 'zod';

/** One flat shape for the form and for IPC, so both sides validate with the same rules. */
export const hostInputSchema = z
  .strictObject({
    id: z.uuid().nullable(),
    label: z.string().trim().min(1, 'Scrie un nume').max(200),
    hostname: z.string().trim().regex(/^[^\s\p{Cc}-][^\s\p{Cc}]*$/u, 'Adresă invalidă').max(255),
    port: z.int('Port invalid').min(1, 'Port invalid').max(65_535, 'Port invalid'),
    username: z.string().trim().regex(/^[^\s\p{Cc}-][^\s\p{Cc}]*$/u, 'User invalid').max(255),
    folder: z.string().trim().max(200),
    authentication: z.enum(['password', 'key', 'agent']),
    /** Empty while editing means "keep the saved password". */
    password: z.string(),
    keyId: z.string(),
  })
  .superRefine((input, context) => {
    if (input.authentication === 'password' && input.id === null && input.password === '') {
      context.addIssue({ code: 'custom', path: ['password'], message: 'Scrie parola' });
    }
    if (input.authentication === 'key' && input.keyId === '') {
      context.addIssue({ code: 'custom', path: ['keyId'], message: 'Alege o cheie' });
    }
  });

export const keyInputSchema = z.strictObject({
  label: z.string().trim().min(1, 'Scrie un nume').max(200),
  privateKey: z.string().trim().min(1, 'Lipește cheia privată'),
  passphrase: z.string(),
});

export type HostInput = z.infer<typeof hostInputSchema>;
export type KeyInput = z.infer<typeof keyInputSchema>;
