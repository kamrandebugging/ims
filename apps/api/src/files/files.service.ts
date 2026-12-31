import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  EXCEL_TYPE,
  FILE_RULES,
  IMPORT_LIMITS,
  type ImportUpload,
  type FileInfo,
  type FilePurpose,
  fileSchema,
  type DocumentUpload,
  type UploadLink,
  type UploadUrl,
} from '@ims/contracts';
import { addOutboxEvent, type Prisma, PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { fileKey, LINK_SECONDS, LogContext, Storage, uploadKey } from '@ims/server';
import { assertAllBranches } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { documentRefused, fileRefused, notUploaded } from './errors.js';
import { readFile } from './document.js';

/** The states before a document belongs to an application or is removed. */
const CHECKABLE: FileInfo['status'][] = ['pending', 'ready', 'refused'];

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Storage) private readonly storage: Storage,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  requestUpload(
    { tenantId, userId }: Principal,
    access: RequestAccess,
    input: UploadUrl,
  ): Promise<UploadLink> {
    // A logo is for the whole institute.
    assertAllBranches(access);
    return this.start(tenantId, { ...input, createdBy: userId });
  }

  /** For somebody without a login. The worker removes the file if no form uses it. */
  requestDocument(tenantId: string, input: DocumentUpload): Promise<UploadLink> {
    return this.start(tenantId, { ...input, purpose: 'application_document', createdBy: null });
  }

  /** An Excel file with students. It is read once and never kept. */
  requestImport({ tenantId, userId }: Principal, { sizeBytes }: ImportUpload) {
    const data = { contentType: EXCEL_TYPE, sizeBytes, createdBy: userId };
    return this.start(tenantId, { ...data, purpose: 'student_import' });
  }

  /** The content of an uploaded Excel file, or null when it did not arrive. */
  async readImport(tenantId: string, id: string): Promise<Buffer | null> {
    const file = await withInstitute(this.db, tenantId, (tx) =>
      tx.file.findFirst({ where: { tenantId, id, purpose: 'student_import', status: 'pending' } }),
    );
    if (!file) throw notFound();
    return this.storage.read(uploadKey(tenantId, id), IMPORT_LIMITS.maxBytes);
  }

  private async start(
    tenantId: string,
    data: {
      contentType: string;
      sizeBytes: number;
      purpose: FilePurpose | 'student_import';
      createdBy: string | null;
    },
  ): Promise<UploadLink> {
    const { contentType, sizeBytes } = data;
    const { id } = await withInstitute(this.db, tenantId, async (tx) => {
      const file = await tx.file.create({ data: { ...data, tenantId }, select: { id: true } });
      if (data.purpose !== 'logo') {
        await addOutboxEvent(tx, {
          queue: 'documents',
          type: 'file.remove_if_unused',
          tenantId,
          payload: { fileId: file.id },
        });
      }
      return file;
    });
    const expiresAt = new Date(Date.now() + LINK_SECONDS * 1000).toISOString();
    const url = await this.storage.uploadLink(uploadKey(tenantId, id), contentType, sizeBytes);
    return {
      fileId: id,
      upload: { method: 'PUT', url, headers: { 'content-type': contentType }, expiresAt },
    };
  }

  /** Looks at what really arrived. Safe to call again. */
  complete({ tenantId, userId }: Principal, access: RequestAccess, id: string): Promise<FileInfo> {
    assertAllBranches(access);
    return this.check(tenantId, id, 'logo', userId);
  }

  completeDocument(tenantId: string, id: string): Promise<FileInfo> {
    return this.check(tenantId, id, 'application_document', null);
  }

  private async check(
    tenantId: string,
    id: string,
    purpose: FilePurpose,
    userId: string | null,
  ): Promise<FileInfo> {
    const found = await withInstitute(this.db, tenantId, (tx) =>
      tx.file.findFirst({ where: { tenantId, id, purpose, status: { in: CHECKABLE } } }),
    );
    if (!found) throw notFound();
    const file = fileSchema.parse(found);
    const refused = purpose === 'logo' ? fileRefused : documentRefused;
    if (file.status === 'ready') return file;
    if (file.status === 'refused') throw refused();

    const rules = FILE_RULES[file.purpose];
    const bytes = await this.storage.read(uploadKey(tenantId, id), rules.maxBytes);
    if (!bytes) throw notUploaded();
    const real = readFile(bytes);
    const accepted =
      bytes.length === file.sizeBytes &&
      real?.contentType === file.contentType &&
      real.pixels <= rules.maxPixels;

    if (accepted) await this.storage.write(fileKey(tenantId, id), bytes, file.contentType);
    const status = accepted ? 'ready' : 'refused';
    await this.finish(tenantId, userId, file, status);
    await this.removeUpload(tenantId, id);
    if (!accepted) throw refused();
    return { ...file, status };
  }

  /** A link to a checked file, for a person who may see it. */
  link(tenantId: string, fileId: string): Promise<string> {
    return this.storage.downloadLink(fileKey(tenantId, fileId));
  }

  /** The documents of an application, each with a link that works for 10 minutes. */
  async documents(tx: Prisma.TransactionClient, tenantId: string, of: Prisma.DocumentWhereInput) {
    const linked = await tx.document.findMany({ where: { ...of, tenantId } });
    const files = await tx.file.findMany({
      where: { tenantId, id: { in: linked.map(({ fileId }) => fileId) } },
    });
    return Promise.all(
      linked.map(async ({ fileId, kind }) => ({
        fileId,
        kind,
        contentType: files.find((file) => file.id === fileId)?.contentType,
        url: await this.link(tenantId, fileId),
      })),
    );
  }

  /** The logo for the header, receipts and forms, or null without one. */
  async logoUrl(tx: Prisma.TransactionClient, tenantId: string): Promise<string | null> {
    const settings = await tx.tenantSettings.findUnique({
      where: { tenantId },
      select: { logoFileId: true },
    });
    return settings?.logoFileId ? this.link(tenantId, settings.logoFileId) : null;
  }

  /** Refuses the file of another institute, of another purpose or not checked. */
  async assertReady(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
    purpose: FilePurpose,
  ): Promise<void> {
    const found = await tx.file.findFirst({ where: { tenantId, id, purpose, status: 'ready' } });
    if (!found) throw notFound();
  }

  private finish(
    tenantId: string,
    userId: string | null,
    file: FileInfo,
    status: 'ready' | 'refused',
  ) {
    const { id, purpose, contentType, sizeBytes } = file;
    return withInstitute(this.db, tenantId, async (tx) => {
      // Two calls at once: the first one decides and is recorded.
      const { count } = await tx.file.updateMany({
        where: { tenantId, id, status: 'pending' },
        data: { status },
      });
      // An application keeps its own files, so a parent's upload needs no entry.
      if (count === 0 || !userId) return;
      await recordAudit(tx, {
        tenantId,
        actor: { type: 'user', userId },
        action: 'file.upload',
        recordType: 'file',
        recordId: id,
        after: { purpose, contentType, sizeBytes, status },
        requestId: this.logs.requestId(),
      });
    });
  }

  /** Best effort: the bucket removes what is left in uploads/ after a day. */
  private async removeUpload(tenantId: string, id: string): Promise<void> {
    await this.storage.remove(uploadKey(tenantId, id)).catch(() => {
      this.logger.warn({ event: 'upload_not_removed', fileId: id });
    });
  }
}
