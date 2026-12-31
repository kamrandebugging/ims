import { featureScenarios } from '../src/testing/feature-scenarios.js';
import {
  academicSessionScenarios,
  branchScenarios,
  feeSettingScenarios,
  logoScenarios,
} from '../src/testing/institute-scenarios.js';
import { signupScenarios } from '../src/testing/signup-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(13);
signupScenarios(world);
featureScenarios(world);
branchScenarios(world);
logoScenarios(world);
academicSessionScenarios(world);
feeSettingScenarios(world);
