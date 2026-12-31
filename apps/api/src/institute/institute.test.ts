import { createFakeWorld } from '../testing/fake-world.js';
import {
  academicSessionScenarios,
  branchScenarios,
  feeSettingScenarios,
  logoScenarios,
} from '../testing/institute-scenarios.js';

const world = createFakeWorld();
branchScenarios(world);
logoScenarios(world);
academicSessionScenarios(world);
feeSettingScenarios(world);
