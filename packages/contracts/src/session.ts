import { z } from 'zod';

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
});

export type Me = z.infer<typeof meSchema>;
export type SwitchInstitute = z.infer<typeof switchInstituteSchema>;
export type Reauthenticate = z.infer<typeof reauthenticateSchema>;
