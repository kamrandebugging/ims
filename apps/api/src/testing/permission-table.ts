/**
 * The permission table of the login design, written here as it appears there. The tests
 * ask the API about every cell, so the code cannot drift from the document unnoticed.
 */
import { ROLE_BASES, type Permission, type RoleBase, type Scope } from '@ims/contracts';

type Cell =
  | 'Yes'
  | 'No'
  | 'All'
  | 'Own'
  | 'Own batches'
  | 'Own children'
  | 'Self'
  | 'Approve'
  | 'Request'
  | 'Request own'
  | 'Fee messages';

interface Row {
  action: string;
  permission: Permission;
  /** The lesser right of a row that has "Request" or "Fee messages" cells. */
  lesser?: Permission;
  /** A right that by its nature reaches only the person's own records. */
  ownOnly?: boolean;
  /** Owner, Admin, Teacher, Accountant, Parent, Student. */
  cells: [Cell, Cell, Cell, Cell, Cell, Cell];
}

// prettier-ignore
export const PERMISSION_TABLE: Row[] = [
  { action: 'Institute settings', permission: 'institute.manage', cells: ['Yes', 'Yes', 'No', 'No', 'No', 'No'] },
  { action: 'Staff and roles', permission: 'staff.manage', cells: ['Yes', 'Yes', 'No', 'No', 'No', 'No'] },
  { action: 'Admissions, edit students', permission: 'student.manage', cells: ['Yes', 'Yes', 'No', 'No', 'No', 'No'] },
  { action: 'View students', permission: 'student.view', cells: ['All', 'All', 'Own batches', 'All', 'Own children', 'Self'] },
  { action: 'Mark attendance', permission: 'attendance.mark', cells: ['Yes', 'Yes', 'Own batches', 'No', 'No', 'No'] },
  { action: 'Enter marks', permission: 'marks.enter', cells: ['Yes', 'Yes', 'Own batches', 'No', 'No', 'No'] },
  { action: 'Create and publish schedules', permission: 'schedule.manage', cells: ['Yes', 'Yes', 'No', 'No', 'No', 'No'] },
  { action: 'Teacher availability', permission: 'availability.manage', lesser: 'availability.request', cells: ['Yes', 'Yes', 'Request own', 'No', 'No', 'No'] },
  { action: 'View schedule', permission: 'schedule.view', cells: ['All', 'All', 'Own', 'No', 'Own children', 'Self'] },
  { action: 'View fees', permission: 'fee.view', cells: ['All', 'All', 'No', 'All', 'Own children', 'Self'] },
  { action: 'Cash entry', permission: 'cash.create', cells: ['Yes', 'Yes', 'No', 'Yes', 'No', 'No'] },
  { action: 'Discounts', permission: 'discount.create', lesser: 'discount.request', cells: ['Yes', 'Yes', 'No', 'Request', 'No', 'No'] },
  { action: 'Refunds', permission: 'refund.approve', lesser: 'refund.request', cells: ['Approve', 'Request', 'No', 'Request', 'No', 'No'] },
  { action: 'Fines', permission: 'fine.manage', cells: ['Yes', 'No', 'No', 'No', 'No', 'No'] },
  { action: 'Profit and partner shares', permission: 'profit.view', cells: ['Yes', 'No', 'No', 'Yes', 'No', 'No'] },
  { action: 'View own share', permission: 'share.view_own', ownOnly: true, cells: ['Yes', 'Yes', 'Yes', 'Yes', 'No', 'No'] },
  { action: 'Bulk WhatsApp', permission: 'message.send', lesser: 'message.send_fee', cells: ['Yes', 'Yes', 'No', 'Fee messages', 'No', 'No'] },
  { action: 'Audit log', permission: 'audit.view', cells: ['Yes', 'Yes', 'No', 'No', 'No', 'No'] },
];

/** How far the role may use the main right of the row: null means it is refused. */
function main(row: Row, cell: Cell): Scope | null {
  if (cell === 'Yes' || cell === 'All' || cell === 'Approve') return row.ownOnly ? 'own' : 'all';
  return cell.startsWith('Own') || cell === 'Self' ? 'own' : null;
}

/** The same for the lesser right, which the main one includes. */
function lesser(cell: Cell): Scope | null {
  if (cell === 'No') return null;
  return cell === 'Request own' ? 'own' : 'all';
}

export interface Question {
  action: string;
  role: RoleBase;
  cell: Cell;
  /** Each right the cell speaks about, with the answer the API must give. */
  asked: { permission: Permission; scope: Scope | null }[];
}

export const QUESTIONS: Question[] = PERMISSION_TABLE.flatMap((row) =>
  ROLE_BASES.map((role, column) => {
    const cell = row.cells[column]!;
    const asked = [{ permission: row.permission, scope: main(row, cell) }];
    if (row.lesser) asked.push({ permission: row.lesser, scope: lesser(cell) });
    return { action: row.action, role, cell, asked };
  }),
);
