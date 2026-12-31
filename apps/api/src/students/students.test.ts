import { createFakeWorld } from '../testing/fake-world.js';
import { familyScenarios, studentScenarios } from '../testing/student-scenarios.js';

const world = createFakeWorld();
studentScenarios(world);
familyScenarios(world);
