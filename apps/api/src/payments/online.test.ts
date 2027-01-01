import { createFakeWorld } from '../testing/fake-world.js';
import { paymentLinkScenarios } from '../testing/payment-link-scenarios.js';
import { merchantAccountScenarios } from '../testing/merchant-account-scenarios.js';

const world = createFakeWorld();
merchantAccountScenarios(world);
paymentLinkScenarios(world);
