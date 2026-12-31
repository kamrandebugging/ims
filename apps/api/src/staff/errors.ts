import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

/** The same words for every reason, so a stranger with a link learns nothing. */
export const invalidInvitation = refusal(
  400,
  'INVALID_INVITATION',
  'Link not accepted',
  'This link is wrong, cancelled, already used or too old. Ask your institute for a new one.',
);
export const invitationExists = refusal(
  409,
  'INVITATION_EXISTS',
  'Already invited',
  'This person already has an open invitation. Send it again or cancel it first.',
);
export const alreadyMember = refusal(
  409,
  'ALREADY_MEMBER',
  'Already added',
  'This person already belongs to the institute.',
);
export const lastOwner = refusal(
  422,
  'LAST_OWNER',
  'One owner must stay',
  'This is the only owner of the institute. Make another person an owner first.',
);
export const ownerBranches = refusal(
  422,
  'OWNER_BRANCHES',
  'An owner has all branches',
  'An owner always works in every branch.',
);
