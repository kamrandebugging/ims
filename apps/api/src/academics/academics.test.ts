import { createFakeWorld } from '../testing/fake-world.js';
import { batchScenarios, courseScenarios } from '../testing/academic-scenarios.js';

const world = createFakeWorld();
courseScenarios(world);
batchScenarios(world);
