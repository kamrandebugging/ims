import { publicFormScenarios } from '../testing/admission-scenarios.js';
import { createFakeWorld } from '../testing/fake-world.js';

const world = createFakeWorld();
publicFormScenarios(world);
