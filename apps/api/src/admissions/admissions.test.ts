import {
  consentScenarios,
  decisionScenarios,
  documentScenarios,
  duplicateScenarios,
  officeScenarios,
  publicFormScenarios,
  repeatedFormScenarios,
} from '../testing/admission-scenarios.js';
import { createFakeWorld } from '../testing/fake-world.js';

const world = createFakeWorld();
publicFormScenarios(world);
documentScenarios(world);
consentScenarios(world);
repeatedFormScenarios(world);
officeScenarios(world);
decisionScenarios(world);
duplicateScenarios(world);
