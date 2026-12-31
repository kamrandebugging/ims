import { z } from 'zod';
import { FEATURES } from './features.js';
import { INSTITUTE_TYPES } from './signup.js';
import { localisedTermsSchema } from './terms.js';

/** Shapes of the session endpoints. See the login design. */

export const switchInstituteSchema = z.strictObject({ tenantId: z.uuid() });
export const reauthenticateSchema = z.strictObject({ password: z.string().min(1).max(256) });

export const refreshedSchema = z.object({ status: z.literal('refreshed') });
export const loggedOutSchema = z.object({ status: z.literal('logged_out') });
export const switchedSchema = z.object({ status: z.literal('switched') });
export const reauthenticatedSchema = z.object({ status: z.literal('reauthenticated') });

const institute = z.object({ id: z.uuid(), name: z.string(), role: z.string() });

export const meSchema = z.object({
  user: z.object({ id: z.uuid(), name: z.string() }),
  /** The institute that requests act in now. */
  institute,
  /** Every institute this login can switch to. */
  institutes: z.array(institute),
  /** What the person may do there. The web app uses it to hide screens, nothing more. */
  permissions: z.array(z.object({ permission: z.string(), scope: z.enum(['all', 'own']) })),
  allBranches: z.boolean(),
  branchIds: z.array(z.uuid()),
  instituteType: z.enum(INSTITUTE_TYPES),
  /** For the header. A link that works for 10 minutes. */
  logoUrl: z.url().nullable(),
  /** What the institute can use now. The API refuses the others. */
  features: z.array(z.enum(FEATURES)),
  /** The institute's own words, for example Batch, Class or Semester, in every language. */
  terms: localisedTermsSchema,
});

export type Me = z.infer<typeof meSchema>;
export type SwitchInstitute = z.infer<typeof switchInstituteSchema>;
export type Reauthenticate = z.infer<typeof reauthenticateSchema>;
