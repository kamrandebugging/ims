-- Wider than before, so the previous version keeps working.
ALTER TABLE "files"
  DROP CONSTRAINT "files_purpose_check",
  DROP CONSTRAINT "files_content_type_check",
  DROP CONSTRAINT "files_creator_check",
  ADD CONSTRAINT "files_purpose_check" CHECK ("purpose" IN ('logo', 'application_document', 'student_import')),
  ADD CONSTRAINT "files_content_type_check" CHECK (
    CASE "purpose"
      WHEN 'student_import' THEN "content_type" = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      WHEN 'logo' THEN "content_type" IN ('image/png', 'image/jpeg')
      ELSE "content_type" IN ('image/png', 'image/jpeg', 'application/pdf')
    END
  ),
  ADD CONSTRAINT "files_creator_check" CHECK ("purpose" = 'application_document' OR "created_by" IS NOT NULL);
