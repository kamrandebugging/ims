import { z } from 'zod';

/** The account of an institute at a payment gateway. Its keys go in and never come out. */

export const MERCHANT_MODES = ['test', 'live'] as const;
export const MERCHANT_STATUSES = ['active', 'disabled'] as const;

/** The name of a payment gateway, for example in an address. */
export const gatewayNameSchema = z.string().regex(/^[a-z][a-z0-9_]{1,29}$/);

export const saveMerchantAccountSchema = z.strictObject({
  mode: z.enum(MERCHANT_MODES),
  /** The number that the gateway gave to the institute. */
  merchantId: z.string().trim().min(1).max(100),
  /**
   * All keys that the gateway needs, by name. Leave them out to keep the saved ones, as long as
   * the mode and the number stay the same.
   */
  keys: z.record(z.string().max(50), z.string().trim().min(1).max(500)).optional(),
  /** A disabled account starts no new payments. Without it: active. */
  status: z.enum(MERCHANT_STATUSES).optional(),
});

/** A gateway that can be used, with the account of the institute. */
export const gatewaySchema = z.object({
  gateway: z.string(),
  /** The names of the keys to enter. */
  keyNames: z.array(z.string()),
  /** Null until the institute has saved one. */
  account: z
    .object({
      id: z.uuid(),
      mode: z.enum(MERCHANT_MODES),
      merchantId: z.string(),
      status: z.enum(MERCHANT_STATUSES),
      updatedAt: z.iso.datetime(),
    })
    .nullable(),
});

export const gatewayListSchema = z.object({ data: z.array(gatewaySchema) });

export type SaveMerchantAccount = z.infer<typeof saveMerchantAccountSchema>;
export type Gateway = z.infer<typeof gatewaySchema>;
export type GatewayList = z.infer<typeof gatewayListSchema>;
