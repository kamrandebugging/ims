import {
  attendanceScenarios,
  correctionMessageScenarios,
  correctionScenarios,
  substituteScenarios,
} from '../src/testing/attendance-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(7);
attendanceScenarios(world);
substituteScenarios(world);
correctionScenarios(world);
correctionMessageScenarios(world);
