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

const lower = (value: unknown) => (typeof value === 'string' ? value.toLowerCase() : '');

function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([field, wanted]) => {
    // The name of a key of several columns, with their values inside.
    if (field.includes('_')) return matches(row, wanted as Where);
    if (field === 'AND') return (wanted as Where[]).every((part) => matches(row, part));
    if (field === 'OR') return (wanted as Where[]).some((part) => matches(row, part));
    const value = row[field] ?? null;
    if (wanted instanceof Date) return value?.valueOf() === wanted.getTime();
    if (!isPlainObject(wanted)) return value === wanted;
    if (Array.isArray(value)) return matchesList(value as Row[], wanted);
    return Object.entries(wanted).every(([test, limit]) => {
      if (test === 'in') {
        // Two dates are equal when their time is.
        const time = value instanceof Date ? value.getTime() : value;
        return (limit as unknown[]).some(
          (one) => (one instanceof Date ? one.getTime() : one) === time,
        );
      }
      if (test === 'notIn') return !(limit as unknown[]).includes(value);
      if (test === 'gt') return (value as Date) > (limit as Date);
      if (test === 'not') return value !== limit;
      if (test === 'gte') return (value as Date) >= (limit as Date);
      if (test === 'lte') return (value as Date) <= (limit as Date);
      if (test === 'mode') return true;
      if (test === 'equals') return lower(value) === lower(limit);
      if (test === 'contains') {
        // The search is written for LIKE, where "\\%" is a plain "%".
        const part = String(limit).replace(/\\(.)/g, '$1').toLowerCase();
        return lower(value).includes(part);
      }
      return value !== null && (value as number) < (limit as number);
    });
  });
}

/** Rows of another table inside this one, such as the branches of a person. */
const matchesList = (
  rows: Row[],
  { some, every, none }: { some?: Where; every?: Where; none?: Where },
) =>
  (!none || !rows.some((row) => matches(row, none))) &&
  (!some || rows.some((row) => matches(row, some))) &&
  (!every || rows.every((row) => matches(row, every)));

function change(row: Row, data: Row): void {
  for (const [field, value] of Object.entries(data)) {
    if (isPlainObject(value) && 'create' in value) {
      row[field] = value['create'];
      continue;
    }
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

  findMany({ where, take, orderBy }: { where: Where; take?: number; orderBy?: { id?: string } }) {
    const found = this.rows.filter((row) => matches(row, where));
    found.sort((a, b) => String(a['id']).localeCompare(String(b['id'])));
    if (orderBy?.id === 'desc') found.reverse();
    return Promise.resolve(found.slice(0, take));
  }

  createMany({ data }: { data: Row[] }) {
    for (const row of data) void this.create({ data: row });
    return Promise.resolve({ count: data.length });
  }

  async groupBy({ by: [field], where }: { by: [string]; where: Where }) {
    const groups = Map.groupBy(await this.findMany({ where }), (row) => row[field]);
    return [...groups].map(([value, rows]) => ({ [field]: value, _count: rows.length }));
  }

  async count({ where }: { where: Where }) {
    return (await this.findMany({ where })).length;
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
    const taken = this.rows.some(
      (row) => row['tenantId'] === data['tenantId'] && row['name'] === data['name'],
    );
    if (taken) return Promise.reject(Object.assign(new Error('unique'), { code: 'P2002' }));
    return super.create({ data });
  }
}

/** The lines of an invoice, which are also seen from the invoice. */
class LineTable extends Table {
  constructor(private readonly invoices: Table) {
    super({ percent: null, discountId: null, installmentId: null });
  }

  override async create({ data }: { data: Row }) {
    const row = await super.create({ data });
    const invoice = this.invoices.rows.find(({ id }) => id === data['invoiceId']);
    if (invoice) invoice['items'] = [...((invoice['items'] as Row[] | undefined) ?? []), row];
    return row;
  }
}

/** Skips a key that the person has used, like ON CONFLICT DO NOTHING. */
class KeyTable extends Table {
  override createMany({ data }: { data: Row[] }) {
    const [row] = data as [Row];
    const same = { tenantId: row['tenantId'], userId: row['userId'], key: row['key'] };
    if (this.rows.some((one) => matches(one, same))) return Promise.resolve({ count: 0 });
    return super.createMany({ data });
  }
}

/** Refuses a second row with the same values in some fields, in any case of the letters. */
class UniqueTable extends Table {
  constructor(
    defaults: Row,
    private readonly fields: string[],
  ) {
    super(defaults);
  }

  override create({ data }: { data: Row }) {
    return this.taken(data) ?? super.create({ data });
  }

  override async update({ where, data }: { where: Where; data: Row }) {
    const row = await this.findUnique({ where });
    return this.taken({ ...row, ...data }) ?? super.update({ where, data });
  }

  override async createMany({ data }: { data: Row[] }) {
    let count = 0;
    for (const row of data) {
      await this.create({ data: row }).then(
        () => (count += 1),
        () => 'skipped as a duplicate',
      );
    }
    return { count };
  }

  private taken(wanted: Row): Promise<never> | null {
    const keyOf = (row: Row) =>
      JSON.stringify(['tenantId', ...this.fields].map((field) => row[field])).toLowerCase();
    const other = this.rows.some((r) => r['id'] !== wanted['id'] && keyOf(r) === keyOf(wanted));
    return other ? Promise.reject(Object.assign(new Error('unique'), { code: 'P2002' })) : null;
  }
}

class StudentTable extends Table {
  override create({ data }: { data: Row }) {
    const taken = this.rows.some(
      (row) => row['tenantId'] === data['tenantId'] && row['studentNo'] === data['studentNo'],
    );
    if (taken) return Promise.reject(Object.assign(new Error('unique'), { code: 'P2002' }));
    return super.create({ data });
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
  readonly auditLog = new Table();
  readonly role = new RoleTable({ isSystem: false });
  readonly branch = new BranchTable();
  readonly file = new Table({ status: 'pending' });
  readonly tenantSettings = new Table({
    logoFileId: null,
    collectIdentity: false,
    studentNoPrefix: 'A',
    lastStudentNo: 0,
    lastInvoiceNo: 0,
    lastReceiptNo: 0,
  });
  readonly course = new UniqueTable({ status: 'active' }, ['name']);
  readonly subject = new UniqueTable({ status: 'active' }, ['name']);
  readonly courseSubject = new Table();
  readonly batch = new UniqueTable(
    { status: 'active', teacherId: null, room: null, combined: false },
    ['branchId', 'academicSessionId', 'courseId', 'name'],
  );
  readonly batchTime = new Table();
  readonly leaveRequest = new Table({
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    note: null,
  });
  readonly feePlan = new Table({ batchId: null });
  readonly feePlanItem = new Table();
  readonly discount = new Table({
    status: 'pending',
    amountPaisa: null,
    percent: null,
    decidedBy: null,
    decidedAt: null,
    note: null,
  });
  readonly installment = new Table({ paidAt: null });
  readonly invoice = new Table();
  readonly invoiceItem = new LineTable(this.invoice);
  readonly advanceEntry = new Table({ invoiceId: null, paymentId: null, refundId: null });
  readonly payment = new Table({ receiptFileId: null, providerTxnId: null, receivedBy: null });
  readonly paymentAllocation = new Table({ refundId: null });
  readonly refund = new Table({ status: 'pending', note: null, decidedBy: null, decidedAt: null });
  readonly account = new Table();
  readonly ledgerEntry = new Table({ paymentId: null, refundId: null, invoiceId: null });
  readonly moneyCheck = new Table();
  readonly merchantAccount = new UniqueTable({ status: 'active', updatedAt: new Date() }, [
    'gateway',
  ]);
  readonly paymentAttempt = new Table({
    status: 'created',
    startedAt: null,
    finishedAt: null,
    providerTxnId: null,
    paymentId: null,
  });
  readonly gatewayEvent = new UniqueTable({ outcome: null, processedAt: null }, ['eventId']);
  readonly paymentLink = new Table({ cancelledAt: null });
  readonly idempotencyKey = new KeyTable();
  readonly attendanceRecord = new UniqueTable({ alertedAt: null, correctedAt: null }, [
    'sessionId',
    'enrollmentId',
  ]);
  readonly classSession = new UniqueTable(
    {
      status: 'scheduled',
      cancelReason: null,
      attendanceSavedAt: null,
      taughtById: null,
      substituteId: null,
      teacherId: null,
    },
    ['batchId', 'date', 'startsAt'],
  );
  readonly job = new Table({
    result: null,
    day: null,
    status: 'waiting',
    done: 0,
    finishedAt: null,
  });
  readonly importRow = new Table({ data: null, studentId: null });
  readonly enrollment = new Table({ status: 'active', endedOn: null, reason: null });
  readonly student = new StudentTable({
    status: 'active',
    address: null,
    deletedAt: null,
    identityHash: null,
    identityLast4: null,
  });
  readonly guardian = new Table({ email: null, whatsappConsentedAt: null });
  readonly studentGuardian = new Table({ isMain: false });
  readonly academicSession = new Table({ isCurrent: false });
  readonly tenantFeature = new Table();
  readonly tenant = new TenantTable((id, type) => this.addDefaults(id, type));
  readonly membership = new Table({ roleId: null, allBranches: false, branches: [] });
  readonly memberships = this.membership.rows as unknown as FakeMembership[];
  readonly application = new Table({
    status: 'new',
    identityHash: null,
    identityLast4: null,
    enteredBy: null,
    decidedBy: null,
    decidedAt: null,
    rejectionReason: null,
    consentMethod: 'online_form',
  });
  readonly document = new Table({ applicationId: null, studentId: null });
  readonly staffInvitation = new Table({
    phone: null,
    email: null,
    acceptedAt: null,
    cancelledAt: null,
  });
  private person = '';

  /** A person joins a new institute, which gets its roles and features as the database would. */
  async addMembership(userId: string, tenantId: string, role: string) {
    await this.membership.create({ data: { userId, tenantId, role, status: 'active' } });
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

  private last: Promise<unknown> = Promise.resolve();

  /** One after the other, which is what the locks do to requests that meet. */
  $transaction<T>(work: (tx: FakeDb) => Promise<T>): Promise<T> {
    const result = this.last.then(() => this.inTurn(work));
    this.last = result.catch(() => undefined);
    return result;
  }

  private async inTurn<T>(work: (tx: FakeDb) => Promise<T>): Promise<T> {
    const undo = Object.values(this)
      .filter((value) => value instanceof Table)
      .map((table) => table.snapshot());
    try {
      return await work(this);
    } catch (error) {
      for (const restore of undo) restore();
      throw error;
    }
  }

  /** Only set_config and SET LOCAL ROLE come here. */
  $executeRaw(_strings: TemplateStringsArray, ...values: unknown[]) {
    if (typeof values[0] === 'string') this.person = values[0];
    return Promise.resolve(1);
  }

  /** The institutes of a person, or the one of a link or a web name. */
  $queryRaw(strings: TemplateStringsArray) {
    if (strings.join('').includes('FROM tenants WHERE slug')) {
      return this.tenant.findMany({ where: { slug: this.person, status: 'active' } });
    }
    if (strings.join('').includes('FROM merchant_accounts')) {
      return this.merchantAccount.findMany({ where: { merchantId: this.person } });
    }
    if (strings.join('').includes('FROM payment_links')) {
      return this.paymentLink.findMany({ where: { tokenHash: this.person } });
    }
    if (strings.join('').includes('invitations')) {
      return this.staffInvitation.findMany({ where: { tokenHash: this.person } });
    }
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
