import { z } from 'zod';
import {
  changeableFields,
  DOCUMENT_KINDS,
  GENDERS,
  GUARDIAN_RELATIONS,
  guardianFields,
  studentFields,
} from './application.js';
import { listQuerySchema } from './list-query.js';
import { branchQuerySchema } from './permissions.js';

/** Shapes of the student endpoints. */

export const STUDENT_STATUSES = ['active', 'left'] as const;
export const ENROLLMENT_STATUSES = ['active', 'transferred', 'left'] as const;

export const createStudentSchema = z.strictObject({
  branchId: z.uuid(),
  student: z.strictObject(studentFields),
  guardian: z.strictObject(guardianFields),
  address: changeableFields.address.optional(),
  /** Needed when somebody like this is here already: why this is another person. */
  duplicateReason: z.string().trim().min(3).max(500).optional(),
});

/** Only the fields that are sent change. Null empties a field. */
export const updateStudentSchema = z
  .strictObject({
    name: changeableFields.name,
    dateOfBirth: changeableFields.dateOfBirth,
    gender: z.enum(GENDERS).nullable(),
    address: changeableFields.address.nullable(),
    /** Null removes the number. */
    identityNumber: changeableFields.identityNumber.nullable(),
    status: z.enum(STUDENT_STATUSES),
    branchId: z.uuid(),
  })
  .partial()
  .refine((change) => Object.keys(change).length > 0, { message: 'Send at least one field.' });

/** Somebody who has a child here already is found by phone number and name. */
export const addGuardianSchema = z.strictObject(guardianFields);

/** Only the fields that are sent change. The name and contact change for all the children. */
export const updateGuardianSchema = z
  .strictObject({
    ...guardianFields,
    email: guardianFields.email.nullable(),
    /** The one to call. Another guardian stops being it. */
    isMain: z.literal(true),
  })
  .partial()
  .refine((change) => Object.keys(change).length > 0, { message: 'Send at least one field.' });

export const MAX_STUDENT_DOCUMENTS = 20;

export const addDocumentSchema = z.strictObject({
  /** A file that was uploaded and checked. */
  fileId: z.uuid(),
  kind: z.enum(DOCUMENT_KINDS),
});

export const studentListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  status: z.enum(STUDENT_STATUSES).optional(),
  batch_id: z.uuid().optional(),
  /** Part of the name, or the student number. */
  search: z.string().trim().min(2).max(100).optional(),
  ...branchQuerySchema.shape,
});

const summary = {
  id: z.uuid(),
  studentNo: z.string(),
  name: z.string(),
  status: z.enum(STUDENT_STATUSES),
  branchId: z.uuid(),
};

export const studentSummarySchema = z.object({
  ...summary,
  /** Where the student is now. */
  batches: z.array(z.object({ id: z.uuid(), name: z.string() })),
});

export const studentListSchema = z.object({
  data: z.array(studentSummarySchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export const studentSchema = z.object({
  ...summary,
  dateOfBirth: z.iso.date(),
  gender: z.enum(GENDERS).nullable(),
  guardians: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      relation: z.enum(GUARDIAN_RELATIONS),
      phone: z.string(),
      email: z.string().nullable(),
      isMain: z.boolean(),
    }),
  ),
  /** Other children of the same guardians, as far as this person may see them. */
  siblings: z.array(z.object({ id: z.uuid(), studentNo: z.string(), name: z.string() })),
  /** All of them, also the ones that ended. */
  enrollments: z.array(
    z.object({
      id: z.uuid(),
      batchId: z.uuid(),
      batchName: z.string(),
      courseName: z.string(),
      status: z.enum(ENROLLMENT_STATUSES),
      startedOn: z.iso.date(),
      endedOn: z.iso.date().nullable(),
      reason: z.string().nullable(),
    }),
  ),
  /** Null for staff who only teach the student. */
  private: z
    .object({
      address: z.string().nullable(),
      /** The last 4 digits. The full number is never shown. */
      identityLast4: z.string().nullable(),
      documents: z.array(
        z.object({
          fileId: z.uuid(),
          kind: z.enum(DOCUMENT_KINDS),
          contentType: z.string(),
          /** Works for 10 minutes. */
          url: z.url(),
        }),
      ),
    })
    .nullable(),
});

export type CreateStudent = z.infer<typeof createStudentSchema>;
export type AddDocument = z.infer<typeof addDocumentSchema>;
export type AddGuardian = z.infer<typeof addGuardianSchema>;
export type UpdateGuardian = z.infer<typeof updateGuardianSchema>;
export type UpdateStudent = z.infer<typeof updateStudentSchema>;
export type StudentListQuery = z.infer<typeof studentListQuerySchema>;
export type StudentList = z.infer<typeof studentListSchema>;
export type Student = z.infer<typeof studentSchema>;
