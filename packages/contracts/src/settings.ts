import type { InstituteType } from './signup.js';

/** What an institute starts with. It can change these later. */
export interface InstituteSettings {
  grouping: 'course_batch' | 'class_section' | 'program_semester';
  feeBasis: 'course' | 'monthly' | 'semester';
  attendanceMode: 'batch' | 'daily' | 'lecture';
  examStyle: 'tests' | 'terms' | 'midterm_final';
  /** Days of the month. */
  invoiceDay: number;
  dueDay: number;
  /** Both are not used any more. Only the owner adds a fine, to one invoice. */
  graceDays: number;
  lateFeePaisa: bigint | null;
  /** A student who joins up to this day pays the full month. */
  fullFeeUntilDay: number;
  /** The part of the fee for joining later in the month. */
  lateJoinPercent: number;
  paymentOrder: 'oldest_first' | 'chosen_by_staff';
  applyAdvance: boolean;
}

/** Approved by the owner on 28 December 2026. The same for every type. */
const FEE_DEFAULTS = {
  invoiceDay: 1,
  dueDay: 10,
  graceDays: 5,
  lateFeePaisa: null,
  fullFeeUntilDay: 15,
  lateJoinPercent: 50,
  paymentOrder: 'oldest_first',
  applyAdvance: true,
} as const;

/** The database fills these in for every new institute. A test compares the two. */
export const DEFAULT_SETTINGS: Record<InstituteType, InstituteSettings> = {
  academy: {
    grouping: 'course_batch',
    feeBasis: 'course',
    attendanceMode: 'batch',
    examStyle: 'tests',
    ...FEE_DEFAULTS,
  },
  school: {
    grouping: 'class_section',
    feeBasis: 'monthly',
    attendanceMode: 'daily',
    examStyle: 'terms',
    ...FEE_DEFAULTS,
  },
  college: {
    grouping: 'program_semester',
    feeBasis: 'semester',
    attendanceMode: 'lecture',
    examStyle: 'midterm_final',
    ...FEE_DEFAULTS,
  },
};
