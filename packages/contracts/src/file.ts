import { z } from 'zod';

/** Shapes of the file endpoints. A file goes straight to storage, never through the API. */

/** What a file is for, with the kinds and the size that are accepted. */
export const FILE_RULES = {
  /** No SVG: it can carry a script. */
  logo: { contentTypes: ['image/png', 'image/jpeg'], maxBytes: 1024 * 1024, maxPixels: 4000 },
} as const;

export const FILE_PURPOSES = ['logo'] as const;
export const IMAGE_TYPES = ['image/png', 'image/jpeg'] as const;

export const uploadUrlSchema = z.strictObject({
  purpose: z.enum(FILE_PURPOSES),
  contentType: z.enum(IMAGE_TYPES),
  /** The exact size. The link accepts no other. */
  sizeBytes: z.number().int().min(1).max(FILE_RULES.logo.maxBytes),
});

export const uploadLinkSchema = z.object({
  fileId: z.uuid(),
  /** Send the file here with this method and these headers, before the link expires. */
  upload: z.object({
    method: z.literal('PUT'),
    url: z.url(),
    headers: z.object({ 'content-type': z.string() }),
    expiresAt: z.iso.datetime(),
  }),
});

export const fileSchema = z.object({
  id: z.uuid(),
  purpose: z.enum(FILE_PURPOSES),
  contentType: z.enum(IMAGE_TYPES),
  sizeBytes: z.number().int(),
  /** Only a "ready" file was checked and can be used. */
  status: z.enum(['pending', 'ready', 'refused']),
});

export type FileInfo = z.infer<typeof fileSchema>;
export type FilePurpose = (typeof FILE_PURPOSES)[number];
export type ImageType = (typeof IMAGE_TYPES)[number];
export type UploadLink = z.infer<typeof uploadLinkSchema>;
export type UploadUrl = z.infer<typeof uploadUrlSchema>;
