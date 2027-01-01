import { createFakeWorld } from '../testing/fake-world.js';
import { feePlanScenarios } from '../testing/fee-scenarios.js';

const world = createFakeWorld();
feePlanScenarios(world);
