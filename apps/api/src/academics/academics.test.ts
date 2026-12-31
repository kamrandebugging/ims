import { createFakeWorld } from '../testing/fake-world.js';
import {
  batchScenarios,
  classScenarios,
  courseScenarios,
  enrollmentScenarios,
} from '../testing/academic-scenarios.js';

const world = createFakeWorld();
courseScenarios(world);
batchScenarios(world);
enrollmentScenarios(world);
classScenarios(world);
