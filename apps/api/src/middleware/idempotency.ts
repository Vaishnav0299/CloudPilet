import { createHash, randomUUID } from 'node:crypto';
import { and, eq, gt, idempotencyKeys, type Database } from '@cloudpilot/db';
import { AppError } from '@cloudpilot/shared';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export async function executeIdempotent<T>(options: {
  db: Database;
  c: Context;
  workspaceId: string;
  rawBody: unknown;
  statusCode: ContentfulStatusCode;
  run: () => Promise<T>;
}): Promise<Response> {
  const key = options.c.req.header('Idempotency-Key')?.trim();
  if (!key) {
    const body = await options.run();
    return options.c.json(body, options.statusCode);
  }

  if (key.length > 128) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
      message: 'Idempotency-Key header must be 128 characters or fewer',
    });
  }

  const method = options.c.req.method;
  const path = options.c.req.path;
  const requestHash = createHash('sha256')
    .update(JSON.stringify(options.rawBody ?? null))
    .digest('hex');

  const now = new Date();
  const existing = await options.db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.workspaceId, options.workspaceId),
        eq(idempotencyKeys.method, method),
        eq(idempotencyKeys.path, path),
        eq(idempotencyKeys.key, key),
        gt(idempotencyKeys.expiresAt, now),
      ),
    )
    .limit(1);

  const hit = existing[0];
  if (hit) {
    if (hit.requestHash !== requestHash) {
      throw new AppError({
        code: 'IDEMPOTENCY_CONFLICT',
        statusCode: 409,
        message: 'Idempotency-Key was reused with a different request payload',
      });
    }
    options.c.header('Idempotency-Replayed', 'true');
    return options.c.json(hit.responseBody, hit.statusCode as ContentfulStatusCode);
  }

  const responseBody = await options.run();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  await options.db
    .insert(idempotencyKeys)
    .values({
      id: randomUUID(),
      workspaceId: options.workspaceId,
      key,
      method,
      path,
      requestHash,
      statusCode: options.statusCode,
      responseBody,
      expiresAt,
    })
    .onConflictDoNothing();

  return options.c.json(responseBody, options.statusCode);
}
