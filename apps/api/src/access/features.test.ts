import { featureProbe } from '../testing/feature-probe.js';
import { featureScenarios } from '../testing/feature-scenarios.js';
import { createFakeWorld } from '../testing/fake-world.js';

featureScenarios(createFakeWorld([featureProbe()]));
