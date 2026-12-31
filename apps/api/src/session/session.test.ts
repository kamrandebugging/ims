import { createFakeWorld } from '../testing/fake-world.js';
import { sessionScenarios } from '../testing/session-scenarios.js';

const world = createFakeWorld();
sessionScenarios(world);
