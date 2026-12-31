/**
 * A small in-memory stand-in for the database, for unit tests. It knows only the calls
 * that the login uses. The same scenarios also run against PostgreSQL in test/.
 */
import {
  DEFAULT_FEATURES,
  DEFAULT_ROLES,
  DEFAULT_SETTINGS,
  FEATURES,
  type InstituteType,
  ROLE_BASES,
} from '@ims/contracts';
import { randomUUID } from 'node:crypto';

let made = 0;
/** Like version 7: later ids are greater, and lists follow the order of creation. */
const nextId = () => `${String((made += 1)).padStart(8, '0')}${randomUUID().slice(8)}`;

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

export interface FakeMembership {
  userId: string;
  tenantId: string;
  role: string;
  status: string;
  roleId?: string;
  allBranches?: boolean;
  branches?: { branchId: string }[];
}

const isPlainObject = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !(value instanceof Date);

function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([field, wanted]) => {
    // The name of a key of several columns, with their values inside.
    if (field.includes('_')) return matches(row, wanted as Where);
    if (field === 'OR') return (wanted as Where[]).some((part) => matches(row, part));
    const value = row[field] ?? null;
    if (!isPlainObject(wanted)) return value === wanted;
    return Object.entries(wanted).every(([test, limit]) => {
      if (test === 'in') return (limit as unknown[]).includes(value);
      if (test === 'gt') return (value as Date) > (limit as Date);
      return value !== null && (value as number) < (limit as number);
    });
  });
}

function change(row: Row, data: Row): void {
  for (const [field, value] of Object.entries(data)) {
    row[field] =
      isPlainObject(value) && 'increment' in value
        ? (row[field] as number) + (value['increment'] as number)
        : value;
  }
}

class Table {
  readonly rows: Row[] = [];
  constructor(private readonly defaults: Row = {}) {}

  create({ data }: { data: Row }) {
    const row = { id: nextId(), createdAt: new Date(), ...this.defaults };
    change(row, data);
    this.rows.push(row);
    return Promise.resolve(row);
  }

  findUnique({ where }: { where: Where }) {
    return Promise.resolve(this.rows.find((row) => matches(row, where)) ?? null);
  }

  findFirst({ where }: { where: Where }) {
    const newestFirst = [...this.rows].reverse();
    return Promise.resolve(newestFirst.find((row) => matches(row, where)) ?? null);
  }

  /** Nothing in memory depends on the difference. */
  findUniqueOrThrow({ where }: { where: Where }) {
    return this.findUnique({ where });
  }

  findMany({ where, take }: { where: Where; take?: number }) {
    const found = this.rows.filter((row) => matches(row, where));
    found.sort((a, b) => String(a['id']).localeCompare(String(b['id'])));
    return Promise.resolve(found.slice(0, take));
  }

  updateMany({ where, data }: { where: Where; data: Row }) {
    const found = this.rows.filter((row) => matches(row, where));
    for (const row of found) change(row, data);
    return Promise.resolve({ count: found.length });
  }

  async update({ where, data }: { where: Where; data: Row }) {
    await this.updateMany({ where, data });
    return this.findUnique({ where });
  }

  async upsert({ where, create, update }: { where: Where; create: Row; update: Row }) {
    const found = await this.findUnique({ where });
    return found ? this.update({ where, data: update }) : this.create({ data: create });
  }

  /** For a transaction that fails: puts every row back as it was. */
  snapshot(): () => void {
    const before = this.rows.map((row) => ({ ...row }));
    return () => void this.rows.splice(0, this.rows.length, ...before);
  }

  deleteMany({ where }: { where: Where }) {
    const keep = this.rows.filter((row) => !matches(row, where));
    const count = this.rows.length - keep.length;
    this.rows.splice(0, this.rows.length, ...keep);
    return Promise.resolve({ count });
  }
}

class RoleTable extends Table {
  override create({ data }: { data: Row }) {
    const { permissions, ...role } = data as Row & { permissions: { create: Row[] } };
    const taken = this.rows.some(
      (row) => row['tenantId'] === role['tenantId'] && row['name'] === role['name'],
    );
    if (taken) return Promise.reject(Object.assign(new Error('unique'), { code: 'P2002' }));
    return super.create({ data: { ...role, permissions: permissions.create } });
  }
}

class BranchTable extends Table {
  constructor() {
    super({ city: null, address: null, phone: null, status: 'active' });
  }

  override create({ data }: { data: Row }) {
    return this.taken(data) ?? super.create({ data });
  }

  override async update({ where, data }: { where: Where; data: Row }) {
    const row = await this.findUnique({ where });
    return this.taken({ ...row, ...data }) ?? super.update({ where, data });
  }

  /** The name is in use by another branch of the institute. */
  private taken(row: Row): Promise<never> | null {
    const name = (value: Row) => String(value['name']).toLowerCase();
    const other = this.rows.some(
      (r) => r['id'] !== row['id'] && r['tenantId'] === row['tenantId'] && name(r) === name(row),
    );
    return other ? Promise.reject(Object.assign(new Error('unique'), { code: 'P2002' })) : null;
  }
}

/** Refuses a web name that is in use, and adds the defaults as the database would. */
class TenantTable extends Table {
  constructor(private readonly added: (id: string, type: InstituteType) => Promise<void>) {
    super({ status: 'active', plan: 'trial' });
  }

  override async create({ data }: { data: Row }) {
    if (this.rows.some((row) => row['slug'] === data['slug'])) {
      throw Object.assign(new Error('unique'), { code: 'P2002' });
    }
    const row = await super.create({ data });
    await this.added(row.id, data['type'] as InstituteType);
    return row;
  }
}

export class FakeDb {
  readonly user = new Table({ phone: null, email: null, passwordChangedAt: null });
  readonly authenticator = new Table({ confirmedAt: null, lastUsedStep: null });
  readonly trustedDevice = new Table();
  readonly passwordReset = new Table({ usedAt: null });
  readonly loginCode = new Table({ usedAt: null, attempts: 0 });
  readonly outboxEvent = new Table();
  readonly authSession = new Table({ revokedAt: null, reauthenticatedAt: null });
  readonly refreshToken = new Table({ usedAt: null });
  readonly memberships: FakeMembership[] = [];
  readonly auditLog = new Table();
  readonly role = new RoleTable({ isSystem: false });
  readonly branch = new BranchTable();
  readonly file = new Table({ status: 'pending' });
  readonly tenantSettings = new Table({ logoFileId: null });
  readonly academicSession = new Table({ isCurrent: false });
  readonly tenantFeature = new Table();
  readonly tenant = new TenantTable((id, type) => this.addDefaults(id, type));
  readonly membership = {
    create: ({ data }: { data: FakeMembership }) => {
      this.memberships.push({ ...data });
      return Promise.resolve(data);
    },
    findFirst: ({ where }: { where: Where }) => {
      const found = this.memberships.find((m) => matches(m as unknown as Row, where));
      return Promise.resolve(
        found ? { roleId: null, allBranches: false, branches: [], ...found } : null,
      );
    },
  };
  private person = '';

  /** A person joins a new institute, which gets its roles and features as the database would. */
  async addMembership(userId: string, tenantId: string, role: string) {
    this.memberships.push({ userId, tenantId, role, status: 'active' });
    await this.tenant.create({ data: { id: tenantId, slug: `test-${tenantId}`, type: 'academy' } });
  }

  private async addDefaults(tenantId: string, type: InstituteType) {
    await this.tenantSettings.create({ data: { tenantId, ...DEFAULT_SETTINGS[type] } });
    for (const feature of FEATURES) {
      const enabled = DEFAULT_FEATURES[type].includes(feature);
      await this.tenantFeature.create({ data: { tenantId, feature, enabled } });
    }
    for (const base of ROLE_BASES) {
      const { name, grants } = DEFAULT_ROLES[base];
      const permissions = { create: grants.map((grant) => ({ ...grant })) };
      await this.role.create({ data: { tenantId, name, base, isSystem: true, permissions } });
    }
  }

  async $transaction<T>(work: (tx: FakeDb) => Promise<T>): Promise<T> {
    const undo = Object.values(this)
      .filter((value) => value instanceof Table)
      .map((table) => table.snapshot());
    const members = this.memberships.length;
    try {
      return await work(this);
    } catch (error) {
      for (const restore of undo) restore();
      this.memberships.splice(members);
      throw error;
    }
  }

  /** Only set_config and SET LOCAL ROLE come here. */
  $executeRaw(_strings: TemplateStringsArray, ...values: unknown[]) {
    if (typeof values[0] === 'string') this.person = values[0];
    return Promise.resolve(1);
  }

  /** Only the list of a person's institutes comes here. */
  $queryRaw() {
    return Promise.resolve(
      this.memberships
        .filter((m) => m.userId === this.person && m.status === 'active')
        .map((m) => ({ ...m, tenantName: 'Test institute' })),
    );
  }

  $disconnect() {
    return Promise.resolve();
  }
}
