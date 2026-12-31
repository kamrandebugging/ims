import {
  invitationScenarios,
  linkSafetyScenarios,
  staffAccessScenarios,
  staffListScenarios,
  staffRemovalScenarios,
} from '../src/testing/staff-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(11);
invitationScenarios(world);
staffAccessScenarios(world);
staffListScenarios(world);
staffRemovalScenarios(world);
linkSafetyScenarios(world);
