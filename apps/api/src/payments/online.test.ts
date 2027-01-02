import { createFakeWorld } from '../testing/fake-world.js';
import { onlinePaymentScenarios } from '../testing/online-payment-scenarios.js';
import { paymentLinkScenarios } from '../testing/payment-link-scenarios.js';
import { merchantAccountScenarios } from '../testing/merchant-account-scenarios.js';

const world = createFakeWorld();
merchantAccountScenarios(world);
paymentLinkScenarios(world);
onlinePaymentScenarios(world);
