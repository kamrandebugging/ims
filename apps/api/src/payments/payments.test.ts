import { createFakeWorld } from '../testing/fake-world.js';
import { paymentScenarios } from '../testing/payment-scenarios.js';

paymentScenarios(createFakeWorld());
