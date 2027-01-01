import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const keyRequired = refusal(
  400,
  'IDEMPOTENCY_KEY_REQUIRED',
  'Request not complete',
  'Send an Idempotency-Key header with 8 to 100 letters, digits, dots, colons or dashes.',
);
export const keyReused = refusal(
  422,
  'IDEMPOTENCY_KEY_REUSED',
  'This form was sent before',
  'The same key was used for a different request. Open the form again.',
);
export const notOneFamily = refusal(
  422,
  'NOT_ONE_FAMILY',
  'Not one family',
  'One payment can be for children who have a guardian in common.',
);
export const invoiceNotOpen = refusal(
  409,
  'INVOICE_NOT_OPEN',
  'Nothing to pay on this invoice',
  'A chosen invoice is paid already or belongs to another student. Load the page again.',
);
export const chooseInvoice = refusal(
  422,
  'CHOOSE_INVOICE',
  'Choose an invoice',
  'Your institute wants staff to choose which invoice is paid first.',
);
export const paidOnRefused = refusal(
  422,
  'PAID_ON_REFUSED',
  'Date not accepted',
  'The money was taken today or in the last 31 days.',
);
export const receiptNotReady = refusal(
  409,
  'RECEIPT_NOT_READY',
  'The receipt is being made',
  'The PDF is ready in a few seconds. Please try again.',
);
export const refundTooLarge = refusal(
  422,
  'REFUND_TOO_LARGE',
  'Refund too large',
  'This is more than what is left of the payment. Refunds that wait for the owner count too.',
);
export const refundDecided = refusal(
  409,
  'REFUND_DECIDED',
  'Already decided',
  'This refund is approved or rejected already.',
);
export const merchantKeysWrong = refusal(
  422,
  'MERCHANT_KEYS_WRONG',
  'Keys not complete',
  'Enter every key that the gateway gave you, and no other. A new account needs its own keys.',
);
export const merchantAccountTaken = refusal(
  409,
  'MERCHANT_ACCOUNT_TAKEN',
  'Account in use',
  'This merchant account is used already. Please contact our team.',
);
export const paymentsNotReady = refusal(
  409,
  'ONLINE_PAYMENTS_NOT_READY',
  'Online payments are not ready',
  'Your institute has no active account at a payment gateway yet.',
);
export const chooseGateway = refusal(
  422,
  'CHOOSE_GATEWAY',
  'Choose how to pay',
  'This institute takes payments in several ways. Choose one of them.',
);
export const gatewayUnavailable = refusal(
  409,
  'GATEWAY_UNAVAILABLE',
  'The payment service does not answer',
  'Nothing was paid. Please try again in a few minutes.',
);
export const invalidSignature = refusal(
  401,
  'INVALID_SIGNATURE',
  'Not accepted',
  'The signature of this message is not correct.',
);
