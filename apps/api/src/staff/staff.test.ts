import { createFakeWorld } from '../testing/fake-world.js';
import { invitationScenarios } from '../testing/staff-scenarios.js';

const world = createFakeWorld();
invitationScenarios(world);
