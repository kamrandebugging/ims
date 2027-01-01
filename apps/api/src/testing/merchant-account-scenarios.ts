import type { Gateway, GatewayList } from '@ims/contracts';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { InstituteWorld } from './institute-scenarios.js';
import { refundClient } from './refund-scenarios.js';

const SALT = 'salt-that-nobody-may-see';
export const GATEWAY = 'test_gateway';

/** Calls the API as the office that sets up a gateway. */
export function merchantClient(world: InstituteWorld) {
  const client = refundClient(world);
  const wanted = (more = {}) => ({
    mode: 'test',
    merchantId: `M-${randomUUID()}`,
    keys: { salt: SALT },
    ...more,
  });
  const save = async (cookie: string, body: object, gateway = GATEWAY) => {
    const answer = await client.put(`merchant-accounts/${gateway}`, body, cookie);
    return {
      status: answer.status,
      text: JSON.stringify(answer.body),
      body: answer.body as unknown as Gateway & { code?: string },
    };
  };
  const gateways = (cookie: string) => client.read<GatewayList>(cookie, 'merchant-accounts');
  /** An institute that can take online payments. */
  const online = async () => {
    const at = await client.paying();
    await client.confirm(at.cookie);
    const { body, status } = await save(at.cookie, wanted());
    expect(status).toBe(200);
    return { ...at, account: body.account! };
  };
  return { ...client, wanted, save, gateways, online };
}

export function merchantAccountScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { wanted, save, gateways, confirm, paying, person, inDatabase, post } =
    merchantClient(world);

  describe('the merchant account of an institute', () => {
    it('is saved with its keys encrypted, and never shows them', async () => {
      const at = await paying();
      await confirm(at.cookie);
      const other = { gateway: 'second_gateway', keyNames: ['salt'], account: null };
      expect((await gateways(at.cookie)).body.data).toEqual([
        { gateway: GATEWAY, keyNames: ['salt'], account: null },
        other,
      ]);
      const body = wanted();
      const saved = await save(at.cookie, body);
      expect(saved).toMatchObject({
        status: 200,
        body: {
          gateway: GATEWAY,
          keyNames: ['salt'],
          account: { mode: 'test', merchantId: body.merchantId, status: 'active' },
        },
      });
      const list = await gateways(at.cookie);
      expect(list.body.data).toEqual([saved.body, other]);

      const rows = await inDatabase(at.id, (tx) =>
        tx.merchantAccount.findMany({ where: { tenantId: at.id } }),
      );
      const audit = await world.auditRows(at.id);
      expect(audit.at(-1)).toMatchObject({
        action: 'merchant_account.save',
        actorType: 'user',
        recordId: saved.body.account!.id,
      });
      for (const text of [saved.text, ...[list.body, rows, audit].map((x) => JSON.stringify(x))]) {
        expect(text).not.toContain(SALT);
      }
      expect(rows[0]!.keysSealed.length).toBeGreaterThan(40);
    });

    it('asks for the password again before every change', async () => {
      const at = await paying();
      const refused = await save(at.cookie, wanted());
      expect(refused).toMatchObject({ status: 403, body: { code: 'PASSWORD_REQUIRED' } });
      expect((await gateways(at.cookie)).body.data[0]!.account).toBeNull();
    });

    it('can be switched off without the keys, but another account needs its own', async () => {
      const at = await paying();
      await confirm(at.cookie);
      const first = wanted();
      await save(at.cookie, first);
      const { keys, ...same } = first;
      expect(keys).toBeDefined();
      const off = await save(at.cookie, { ...same, status: 'disabled' });
      expect(off.body.account).toMatchObject({ status: 'disabled', merchantId: first.merchantId });
      for (const other of [{ mode: 'live' }, { merchantId: 'M-other' }]) {
        const { status, body } = await save(at.cookie, { ...same, ...other });
        expect([status, body.code]).toEqual([422, 'MERCHANT_KEYS_WRONG']);
      }
    });

    it('is refused with wrong keys, an unknown gateway or a wrong shape', async () => {
      const at = await paying();
      await confirm(at.cookie);
      const { keys, ...without } = wanted();
      for (const body of [
        without,
        { ...without, keys: {} },
        wanted({ keys: { ...keys, x: 'y' } }),
      ]) {
        const refused = await save(at.cookie, body);
        expect([refused.status, refused.body.code]).toEqual([422, 'MERCHANT_KEYS_WRONG']);
        expect(refused.text).not.toContain(SALT);
      }
      expect((await save(at.cookie, wanted(), 'nobody')).status).toBe(404);
      for (const wrong of [{ mode: 'other' }, { merchantId: '' }, { keys: { salt: '' } }]) {
        expect((await save(at.cookie, wanted(wrong))).status).toBe(400);
      }
    });

    it('is managed only by people of the whole institute who may change its settings', async () => {
      const at = await paying();
      const branch = await post('branches', { name: 'North' }, at.cookie);
      const north = [branch.body['id'] as string];
      const people = {
        accountant: await person(at.id, 'accountant'),
        teacher: await person(at.id, 'teacher'),
        parent: await person(at.id, 'parent'),
        oneBranch: await person(at.id, 'admin', north),
      };
      for (const [name, { cookie }] of Object.entries(people)) {
        expect([name, (await save(cookie, wanted())).status]).toEqual([name, 403]);
        expect([name, (await gateways(cookie)).status]).toEqual([name, 403]);
      }
      const other = await paying();
      await confirm(at.cookie);
      await save(at.cookie, wanted());
      expect((await gateways(other.cookie)).body.data[0]!.account).toBeNull();

      await world.setFeature(at.id, 'online_payments', false);
      expect((await save(at.cookie, wanted())).body.code).toBe('FEATURE_DISABLED');
    });
  });
}
