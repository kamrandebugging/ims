// Two made-up institutes for local development. Every name, address and number is fake:
// example.test can never receive mail, and no phone number starts with +920.
import type { MembershipRole, Prisma, TenantType } from '../src/index.js';

/** Fixed ids, so a second run finds the same rows. The first digit after 7000 is the kind. */
const id = (kind: number, number: number) =>
  `01900000-0000-7000-8000-${kind}${String(number).padStart(11, '0')}`;

interface Person {
  user: number;
  role: MembershipRole;
  /** 'all', or which of the two branches. */
  branches: 'all' | number[];
}

interface Institute {
  number: number;
  name: string;
  slug: string;
  type: TenantType;
  people: Person[];
}

export const SEED_USERS = [
  'Academy Owner',
  'Academy Admin',
  'Academy Teacher',
  'Academy Accountant',
  'Academy Parent',
  'Academy Student',
  'School Owner',
  'School Admin',
  'School Teacher',
  'School Student',
  // Teaches at the academy and is a parent at the school.
  'Shared Person',
].map((name, index) => ({
  id: id(1, index + 1),
  name: `Demo ${name}`,
  email: `${name.toLowerCase().replace(' ', '.')}@example.test`,
  phone: `+920${String(index + 1).padStart(9, '0')}`,
}));

export const SEED_INSTITUTES: Institute[] = [
  {
    number: 1,
    name: 'Demo Academy',
    slug: 'demo-academy',
    type: 'academy',
    people: [
      { user: 1, role: 'owner', branches: 'all' },
      { user: 2, role: 'admin', branches: [1] },
      { user: 3, role: 'teacher', branches: [1, 2] },
      { user: 4, role: 'accountant', branches: 'all' },
      { user: 5, role: 'parent', branches: [1] },
      { user: 6, role: 'student', branches: [1] },
      { user: 11, role: 'teacher', branches: [2] },
    ],
  },
  {
    number: 2,
    name: 'Demo School',
    slug: 'demo-school',
    type: 'school',
    people: [
      { user: 7, role: 'owner', branches: 'all' },
      { user: 8, role: 'admin', branches: [1] },
      { user: 9, role: 'teacher', branches: [2] },
      { user: 10, role: 'student', branches: [1] },
      { user: 11, role: 'parent', branches: [1] },
    ],
  },
];

export const seedInstituteId = (number: number) => id(2, number);

/** Adds what is missing and changes nothing that is there, so it is safe to run again. */
export async function seedDemoData(tx: Prisma.TransactionClient): Promise<void> {
  await tx.user.createMany({ data: SEED_USERS, skipDuplicates: true });

  for (const institute of SEED_INSTITUTES) {
    const tenantId = seedInstituteId(institute.number);
    const branchId = (branch: number) => id(3, institute.number * 10 + branch);
    const membershipId = (user: number) => id(4, institute.number * 100 + user);
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;

    const { name, slug, type } = institute;
    await tx.tenant.createMany({
      data: [{ id: tenantId, name, slug, type }],
      skipDuplicates: true,
    });
    await tx.branch.createMany({
      data: [
        { id: branchId(1), tenantId, name: 'Main branch', city: 'Lahore' },
        { id: branchId(2), tenantId, name: 'North branch', city: 'Lahore' },
      ],
      skipDuplicates: true,
    });
    await tx.membership.createMany({
      data: institute.people.map((person) => ({
        id: membershipId(person.user),
        tenantId,
        userId: id(1, person.user),
        role: person.role,
        status: 'active' as const,
        allBranches: person.branches === 'all',
      })),
      skipDuplicates: true,
    });
    await tx.membershipBranch.createMany({
      data: institute.people.flatMap((person) =>
        person.branches === 'all'
          ? []
          : person.branches.map((branch) => ({
              tenantId,
              membershipId: membershipId(person.user),
              branchId: branchId(branch),
            })),
      ),
      skipDuplicates: true,
    });
  }
}
