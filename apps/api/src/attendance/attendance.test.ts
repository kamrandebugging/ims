import {
  attendanceScenarios,
  correctionMessageScenarios,
  correctionScenarios,
  leaveRequestScenarios,
  substituteScenarios,
} from '../testing/attendance-scenarios.js';
import { createFakeWorld } from '../testing/fake-world.js';

const world = createFakeWorld();
attendanceScenarios(world);
substituteScenarios(world);
correctionScenarios(world);
correctionMessageScenarios(world);
leaveRequestScenarios(world);
