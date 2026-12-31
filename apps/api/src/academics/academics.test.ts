import { createFakeWorld } from '../testing/fake-world.js';
import { courseScenarios } from '../testing/academic-scenarios.js';

const world = createFakeWorld();
courseScenarios(world);
