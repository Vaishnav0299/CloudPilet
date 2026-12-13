import { z } from 'zod';

export const cloudflareCredentialSchema = z
  .object({
    accountId: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{32}$/i, 'Cloudflare Account ID must be a 32-character hexadecimal ID')
      .transform((val) => val.toLowerCase()),
    tokenType: z.enum(['user', 'account']).default('user'),
    apiToken: z
      .string()
      .trim()
      .min(16, 'Scoped Cloudflare API token must be at least 16 characters')
      .max(512, 'Cloudflare API token exceeds maximum length'),
  })
  .strict();

export type CloudflareCredentials = z.infer<typeof cloudflareCredentialSchema>;

export const cloudflareApiErrorItemSchema = z.object({
  code: z.number(),
  message: z.string(),
});

export type CloudflareApiErrorItem = z.infer<typeof cloudflareApiErrorItemSchema>;

export const cloudflarePageInfoSchema = z.object({
  page: z.number().int().nonnegative().optional(),
  per_page: z.number().int().positive().optional(),
  count: z.number().int().nonnegative().optional(),
  total_count: z.number().int().nonnegative().optional(),
  total_pages: z.number().int().nonnegative().optional(),
  cursor: z.string().nullish().transform((v) => v ?? undefined),
});

export function createCloudflareEnvelopeSchema<TResult extends z.ZodTypeAny>(resultSchema: TResult) {
  return z.object({
    success: z.boolean(),
    errors: z.array(cloudflareApiErrorItemSchema).default([]),
    messages: z.array(z.unknown()).default([]),
    result: resultSchema.nullable().optional(),
    result_info: cloudflarePageInfoSchema.optional(),
  });
}

export const tokenVerifyResultSchema = z.object({
  id: z.string().min(1),
  status: z.string().min(1),
  not_before: z.string().datetime({ offset: true }).nullish(),
  expires_on: z.string().datetime({ offset: true }).nullish(),
});

export const cloudflareAccountResultSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.string().optional(),
  created_on: z.string().optional(),
  settings: z
    .object({
      enforce_twofactor: z.boolean().optional(),
      use_account_custom_ns_by_default: z.boolean().optional(),
    })
    .optional(),
});

export const cloudflareZoneSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  account: z.object({ id: z.string().min(1) }).optional(),
  name: z.string().min(1),
  status: z.string().default('unknown'),
  paused: z.boolean().optional().default(false),
  type: z.string().optional(),
  plan: z
    .object({
      id: z.string().optional(),
      name: z.string().optional(),
    })
    .optional(),
  created_on: z.string().optional(),
  modified_on: z.string().optional(),
});

export type CloudflareZone = z.infer<typeof cloudflareZoneSchema>;

export const cloudflareDnsRecordSchema = z.object({
  id: z.string().min(1),
  zone_id: z.string().optional(),
  zone_name: z.string().optional(),
  name: z.string().min(1),
  type: z.string().min(1),
  ttl: z.number().int().nonnegative().optional(),
  proxiable: z.boolean().optional().default(false),
  proxied: z.boolean().optional().default(false),
  locked: z.boolean().optional().default(false),
  created_on: z.string().optional(),
  modified_on: z.string().optional(),
});

export type CloudflareDnsRecord = z.infer<typeof cloudflareDnsRecordSchema>;

export const cloudflareWorkerScriptSchema = z.object({
  id: z.string().min(1),
  tag: z.string().nullish(),
  etag: z.string().optional(),
  handlers: z.array(z.string()).nullish(),
  usage_model: z.string().nullish(),
  created_on: z.string().optional(),
  modified_on: z.string().optional(),
});

export type CloudflareWorkerScript = z.infer<typeof cloudflareWorkerScriptSchema>;

export const cloudflarePagesProjectSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  subdomain: z.string().optional(),
  domains: z.array(z.string()).nullish(),
  production_branch: z.string().optional(),
  created_on: z.string().optional(),
  latest_deployment: z
    .object({
      id: z.string().optional(),
      environment: z.string().optional(),
      url: z.string().optional(),
      created_on: z.string().optional(),
      modified_on: z.string().optional(),
      latest_stage: z
        .object({
          name: z.string().optional(),
          status: z.string().optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

export type CloudflarePagesProject = z.infer<typeof cloudflarePagesProjectSchema>;

export const cloudflareR2BucketsResultSchema = z.object({
  buckets: z.array(
    z.object({
      name: z.string().min(1),
      creation_date: z.string().optional(),
      location: z.string().optional(),
      jurisdiction: z.string().optional(),
      storage_class: z.string().optional(),
    }),
  ),
});

export type CloudflareR2Bucket = z.infer<typeof cloudflareR2BucketsResultSchema>['buckets'][number];

export const cloudflareD1Schema = z.object({
  uuid: z.string().min(1),
  name: z.string().min(1),
  created_at: z.string().nullish(),
  jurisdiction: z.string().nullish(),
  file_size: z.number().nonnegative().nullish(),
  version: z.string().nullish(),
});

export const cloudflareNamespaceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  jurisdiction: z.string().nullish(),
  supports_url_encoding: z.boolean().optional(),
});

export const cloudflareTunnelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  account_tag: z.string().optional(),
  status: z.string().nullish(),
  created_at: z.string().nullish(),
  deleted_at: z.string().nullish(),
  config_src: z.string().optional(),
});

export const cloudflareQueueSchema = z.object({
  queue_id: z.string().min(1),
  queue_name: z.string().min(1),
  created_on: z.string().nullish(),
  settings: z.object({ delivery_paused: z.boolean().optional() }).nullish(),
  consumers_total_count: z.number().int().nonnegative().optional(),
  producers_total_count: z.number().int().nonnegative().optional(),
});
