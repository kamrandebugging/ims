import { GENDERS, GUARDIAN_RELATIONS, type ImportColumn } from '@ims/contracts';

export interface Column {
  name: ImportColumn;
  heading: string;
  required: boolean;
  example: string;
  help: string;
}

const column = (
  name: ImportColumn,
  heading: string,
  required: boolean,
  example: string,
  help: string,
): Column => ({ name, heading, required, example, help });

const list = (values: readonly string[]) => values.join(', ');

/** The template, in its order. */
export const COLUMNS: Column[] = [
  column(
    'admission_number',
    'Admission number',
    false,
    '',
    'Leave it empty for a new student, and IMS gives the number. A row with a number is a student who is here already.',
  ),
  column('student_name', 'Student name', true, 'Ayesha Khan', 'The full name.'),
  column(
    'date_of_birth',
    'Date of birth',
    true,
    '25/04/2015',
    'A date, or day/month/year such as 25/04/2015.',
  ),
  column('gender', 'Gender', false, 'female', `One of: ${list(GENDERS)}.`),
  column(
    'identity_number',
    'B-Form or CNIC',
    false,
    '',
    '13 digits, with or without lines. Only when your institute collects these numbers.',
  ),
  column('guardian_name', 'Guardian name', true, 'Imran Khan', 'The parent or guardian to call.'),
  column('relation', 'Relation', true, 'father', `One of: ${list(GUARDIAN_RELATIONS)}.`),
  column(
    'guardian_phone',
    'Guardian phone',
    true,
    '0300 0000000',
    'A number in Pakistan. The same name and number for two students makes them siblings.',
  ),
  column('guardian_email', 'Guardian email', false, 'parent@example.com', 'An email address.'),
  column('address', 'Address', false, '12 Example Road, Lahore', 'The home address.'),
  column('course', 'Course', false, '', 'The course, class or program. Needed with a batch.'),
  column('batch', 'Batch', false, '', 'The batch, section or semester, exactly as in IMS.'),
];
