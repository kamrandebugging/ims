import { createFakeWorld } from '../testing/fake-world.js';
import {
  invitationScenarios,
  linkSafetyScenarios,
  staffAccessScenarios,
  staffListScenarios,
  staffRemovalScenarios,
} from '../testing/staff-scenarios.js';

const world = createFakeWorld();
invitationScenarios(world);
staffAccessScenarios(world);
staffListScenarios(world);
staffRemovalScenarios(world);
linkSafetyScenarios(world);
