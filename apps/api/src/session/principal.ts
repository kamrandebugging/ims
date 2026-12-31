import type { Scope } from '@ims/contracts';
import type { MembershipAccess, MembershipRole, OwnMembership } from '@ims/db';

/** Staff use a password, parents and students a code. A login reaches only those roles. */
export type LoginMethod = 'password' | 'code';

/** Who is making the request, checked on every request. */
export interface Principal {
  userId: string;
  sessionId: string;
  /** The institute the request acts in. */
  tenantId: string;
  role: MembershipRole;
  institutes: OwnMembership[];
  method: LoginMethod;
  reauthenticatedAt: Date | null;
}

/** What the right of this endpoint allows the person who is asking. */
export interface RequestAccess extends MembershipAccess {
  /** own: only their own batches, children or self. The service must apply it. */
  scope: Scope;
}
