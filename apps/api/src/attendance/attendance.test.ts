import {
  attendanceScenarios,
  correctionMessageScenarios,
  correctionScenarios,
  substituteScenarios,
} from '../testing/attendance-scenarios.js';
import { createFakeWorld } from '../testing/fake-world.js';

const world = createFakeWorld();
attendanceScenarios(world);
substituteScenarios(world);
correctionScenarios(world);
correctionMessageScenarios(world);
