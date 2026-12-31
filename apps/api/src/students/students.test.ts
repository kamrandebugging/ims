import { createFakeWorld } from '../testing/fake-world.js';
import {
  familyScenarios,
  identityScenarios,
  importCheckScenarios,
  importStartScenarios,
  studentScenarios,
} from '../testing/student-scenarios.js';

const world = createFakeWorld();
studentScenarios(world);
familyScenarios(world);
identityScenarios(world);
importCheckScenarios(world);
importStartScenarios(world);
