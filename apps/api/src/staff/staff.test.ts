import { createFakeWorld } from '../testing/fake-world.js';
import { invitationScenarios, staffAccessScenarios } from '../testing/staff-scenarios.js';

const world = createFakeWorld();
invitationScenarios(world);
staffAccessScenarios(world);
