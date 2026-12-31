import { studentScenarios } from '../src/testing/student-scenarios.js';
import { createRealWorld } from './support/real-world.js';

studentScenarios(createRealWorld(9));
