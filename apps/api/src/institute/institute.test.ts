import { createFakeWorld } from '../testing/fake-world.js';
import {
  academicSessionScenarios,
  branchScenarios,
  logoScenarios,
} from '../testing/institute-scenarios.js';

const world = createFakeWorld();
branchScenarios(world);
logoScenarios(world);
academicSessionScenarios(world);
