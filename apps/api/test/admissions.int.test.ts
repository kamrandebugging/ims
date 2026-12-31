import {
  consentScenarios,
  documentScenarios,
  publicFormScenarios,
} from '../src/testing/admission-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(10);
publicFormScenarios(world);
documentScenarios(world);
consentScenarios(world);
