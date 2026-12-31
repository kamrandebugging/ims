import {
  batchScenarios,
  classScenarios,
  courseScenarios,
  enrollmentScenarios,
} from '../src/testing/academic-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(8);
courseScenarios(world);
batchScenarios(world);
enrollmentScenarios(world);
classScenarios(world);
