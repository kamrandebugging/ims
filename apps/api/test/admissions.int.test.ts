import {
  consentScenarios,
  decisionScenarios,
  documentScenarios,
  duplicateScenarios,
  officeScenarios,
  publicFormScenarios,
  repeatedFormScenarios,
} from '../src/testing/admission-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(10);
publicFormScenarios(world);
documentScenarios(world);
consentScenarios(world);
repeatedFormScenarios(world);
officeScenarios(world);
decisionScenarios(world);
duplicateScenarios(world);
