import { createFakeWorld } from '../testing/fake-world.js';
import { discountScenarios, feePlanScenarios } from '../testing/fee-scenarios.js';

const world = createFakeWorld();
feePlanScenarios(world);
discountScenarios(world);
