import {
  DEFAULT_FEATURES,
  FEATURES,
  INSTITUTE_TYPES,
  type InstituteType,
  type Me,
  type SignedUp,
} from '@ims/contracts';
import { randomInt } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { SessionService } from '../session/session.service.js';
import { signupClient, type SignupWorld } from './signup-scenarios.js';

/** The world needs the app to have the feature probe endpoints. */
export function featureScenarios(world: SignupWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { post, get, form, codeFor, cookieOf } = signupClient(world);

  async function signUp(type: InstituteType) {
    const phone = `+9200${String(randomInt(10_000_000)).padStart(7, '0')}`;
    const created = await post('signup', form(phone, await codeFor(phone), type));
    const { institute } = created.body as unknown as SignedUp;
    return { id: institute.id, cookie: await cookieOf(phone) };
  }

  describe('terms', () => {
    it.each([
      ['academy', 'Batch', 'Course', 'بیچ'],
      ['school', 'Class', 'Class', 'کلاس'],
      ['college', 'Semester', 'Program', 'سمسٹر'],
    ] as const)('of an %s say %s', async (type, group, course, urdu) => {
      const { terms } = (await get('me', (await signUp(type)).cookie)).body as Me;

      expect(terms.en).toMatchObject({ group: { one: group }, course: { one: course } });
      expect(terms.ur.group.one).toBe(urdu);
      expect(terms['ur-Latn'].group.one).toBe(group);
    });
  });

  describe('features', () => {
    it.each(INSTITUTE_TYPES)(
      'of a new %s are what the API allows and GET /me lists',
      async (type) => {
        const { cookie } = await signUp(type);
        const me = (await get('me', cookie)).body as Me;
        expect(me).toMatchObject({ instituteType: type, institute: { role: 'owner' } });
        expect(me.features).toEqual(DEFAULT_FEATURES[type]);
        expect(me.permissions.length).toBeGreaterThan(0);

        for (const feature of FEATURES) {
          const response = await get(`feature/${feature}`, cookie);
          const answer = { feature, status: response.status, body: response.body as object };
          if (DEFAULT_FEATURES[type].includes(feature))
            expect(answer).toMatchObject({ status: 200 });
          else expect(answer).toMatchObject({ status: 403, body: { code: 'FEATURE_DISABLED' } });
        }
      },
    );

    it('change on the next request, for this institute only', async () => {
      const [school, other] = [await signUp('school'), await signUp('school')];
      expect((await get('feature/fees', school.cookie)).status).toBe(200);

      await world.setFeature(school.id, 'fees', false);
      await world.setFeature(school.id, 'installments', true);

      expect((await get('feature/fees', school.cookie)).status).toBe(403);
      expect((await get('feature/installments', school.cookie)).status).toBe(200);
      const { features } = (await get('me', school.cookie)).body as Me;
      expect(features).not.toContain('fees');
      expect(features).toContain('installments');
      expect((await get('feature/fees', other.cookie)).status).toBe(200);
    });

    it('do not replace the permission', async () => {
      const teacher = await world.addPerson('teacher', 'harbour-spoon-41-قلم');
      const { access } = await world.app().get(SessionService).start(teacher.id, 'password');
      const refused = await get('feature/for-managers', `__Host-access=${access}`);
      expect(refused.body).toMatchObject({ code: 'NOT_PERMITTED' });

      const [academy, school] = [await signUp('academy'), await signUp('school')];
      const off = await get('feature/for-managers', academy.cookie);
      expect(off.body).toMatchObject({ code: 'FEATURE_DISABLED' });
      expect((await get('feature/for-managers', school.cookie)).status).toBe(200);
    });

    it('close a public endpoint that asks for one, and one without a login', async () => {
      expect((await get('feature/public-mistake', '')).status).toBe(403);
      expect((await get('feature/fees', '')).status).toBe(401);
    });
  });
}
