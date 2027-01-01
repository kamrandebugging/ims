import { createFakeWorld } from '../testing/fake-world.js';
import { paymentScenarios } from '../testing/payment-scenarios.js';
import { refundScenarios } from '../testing/refund-scenarios.js';

const world = createFakeWorld();
paymentScenarios(world);
refundScenarios(world);
