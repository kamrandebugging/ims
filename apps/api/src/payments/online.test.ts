import { createFakeWorld } from '../testing/fake-world.js';
import { merchantAccountScenarios } from '../testing/merchant-account-scenarios.js';

const world = createFakeWorld();
merchantAccountScenarios(world);
