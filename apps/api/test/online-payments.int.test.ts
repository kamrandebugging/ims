import { expect, it } from 'vitest';
import {
  merchantAccountScenarios,
  merchantClient,
} from '../src/testing/merchant-account-scenarios.js';
import { onlinePaymentScenarios } from '../src/testing/online-payment-scenarios.js';
import { paymentLinkScenarios } from '../src/testing/payment-link-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(15);
merchantAccountScenarios(world);
paymentLinkScenarios(world);
onlinePaymentScenarios(world);

/** Only a real database can show this. */
it('a merchant number belongs to one institute', async () => {
  const { online, paying, confirm, save, wanted } = merchantClient(world);
  const { account } = await online();
  const other = await paying();
  await confirm(other.cookie);
  const taken = await save(other.cookie, wanted({ merchantId: account.merchantId }));
  expect(taken).toMatchObject({ status: 409, body: { code: 'MERCHANT_ACCOUNT_TAKEN' } });
});
