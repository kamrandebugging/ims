import { loginScenarios } from '../src/testing/login-scenarios.js';
import { permissionScenarios } from '../src/testing/permission-scenarios.js';
import { sessionScenarios } from '../src/testing/session-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(12);
loginScenarios(world);
sessionScenarios(world);
permissionScenarios(world);
