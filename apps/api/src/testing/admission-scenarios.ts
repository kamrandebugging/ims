import type { ApplicationReceived } from '@ims/contracts';
import { PrismaClient, type Prisma, withInstitute } from '@ims/db';
import { randomInt } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { instituteClient, type InstituteWorld } from './institute-scenarios.js';

// Never a real number: nothing in Pakistan starts with +920.
export const newPhone = () => `+9200${String(randomInt(10_000_000)).padStart(7, '0')}`;
// Made up. No real number starts with 00000.
export const IDENTITY = '00000-7654321-8';

export const form = (branchId: string, more: object = {}) => ({
  branchId,
  course: 'Class 5',
  student: { name: 'Ayesha Test', dateOfBirth: '2016-05-04', gender: 'female' },
  guardian: { name: 'Parent Test', relation: 'mother', phone: newPhone() },
  consent: { version: '2026-12-31', language: 'en', accepted: true, whatsapp: false },
  ...more,
});

/** Calls the API as a parent with the public form, and as the office. */
export function admissionClient(world: InstituteWorld) {
  const client = instituteClient(world);
  const apply = (slug: string, body: object) => client.post(`public/${slug}/applications`, body);
  const inDatabase = <T>(tenantId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    withInstitute(world.app().get(PrismaClient), tenantId, work);
  const stored = (tenantId: string) =>
    inDatabase(tenantId, (tx) =>
      tx.application.findMany({ where: { tenantId }, orderBy: { id: 'asc' } }),
    );
  return { ...client, apply, inDatabase, stored };
}

export function publicFormScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { apply, owner, post, patch, stored, inDatabase } = admissionClient(world);

  describe('the public admission form', () => {
    it('saves an application for the institute of the address, and tells nothing back', async () => {
      const [one, two] = [await owner(), await owner()];
      const student = { name: 'Ayesha Test', dateOfBirth: '2016-05-04', identityNumber: IDENTITY };
      const body = form(one.branchId, {
        student,
        guardian: {
          name: 'Parent Test',
          relation: 'father',
          phone: '0009 1234567',
          email: 'Parent@Example.test',
        },
        address: '12 Test Road',
      });
      const answer = await apply(one.slug, body);
      expect(answer.status).toBe(201);
      const { reference } = answer.body as unknown as ApplicationReceived;
      expect(answer.body).toEqual({ status: 'received', reference });
      expect(reference).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);

      const [row] = await stored(one.id);
      expect(row).toMatchObject({
        reference,
        status: 'new',
        source: 'online',
        branchId: one.branchId,
        course: 'Class 5',
        studentName: 'Ayesha Test',
        guardianPhone: '+920091234567',
        guardianEmail: 'parent@example.test',
        identityLast4: '3218',
      });
      expect(JSON.stringify(row)).not.toContain('7654321');
      expect(await stored(two.id)).toEqual([]);
    });

    it('is not found for an unknown or closed institute, or without admissions', async () => {
      const [one, two] = [await owner(), await owner()];
      expect((await apply('no-such-institute', form(one.branchId))).status).toBe(404);
      await world.setFeature(one.id, 'admissions', false);
      expect((await apply(one.slug, form(one.branchId))).status).toBe(404);
      await inDatabase(two.id, (tx) =>
        tx.tenant.update({ where: { id: two.id }, data: { status: 'suspended' } }),
      );
      expect((await apply(two.slug, form(two.branchId))).status).toBe(404);
      expect([await stored(one.id), await stored(two.id)]).toEqual([[], []]);
    });

    it('takes only an open branch of the same institute', async () => {
      const [one, two] = [await owner(), await owner()];
      expect((await apply(one.slug, form(two.branchId))).status).toBe(404);
      const { body } = await post('branches', { name: 'Closed' }, one.cookie);
      const id = body['id'] as string;
      await patch(`branches/${id}`, { status: 'inactive' }, one.cookie);
      expect((await apply(one.slug, form(id))).status).toBe(404);
      expect(await stored(one.id)).toEqual([]);
    });

    it('refuses what is not a complete form', async () => {
      const { slug, branchId, id } = await owner();
      const good = form(branchId);
      const wrong = [
        { ...good, consent: undefined },
        { ...good, consent: { ...good.consent, accepted: false } },
        { ...good, student: { ...good.student, dateOfBirth: '2099-01-01' } },
        { ...good, student: { ...good.student, identityNumber: '1234' } },
        { ...good, guardian: { ...good.guardian, relation: 'uncle' } },
        { ...good, guardian: { ...good.guardian, phone: '+1 202 555 0100' } },
        { ...good, tenantId: id },
        { ...good, status: 'approved' },
      ];
      for (const body of wrong) {
        await world.resetLimits();
        expect((await apply(slug, body)).status).toBe(400);
      }
      expect(await stored(id)).toEqual([]);
    });
  });
}
