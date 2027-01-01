import { discountScenarios, feePlanScenarios } from '../src/testing/fee-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(14);
feePlanScenarios(world);
discountScenarios(world);
