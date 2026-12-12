import { randomUUID } from 'node:crypto';
import { and, asc, eq, memberships, session, user, workspaces } from '@cloudpilot/db';
import {
  AppError,
  addMemberByEmailSchema,
  createWorkspaceSchema,
  updateMemberRoleSchema,
  type WorkspaceMemberDto,
} from '@cloudpilot/shared';
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { recordAuditLog } from '../audit.js';
import type { AppDeps, AppEnv } from '../context.js';
import { getClientMeta, requireAuth, requireWorkspacePermission } from '../middleware/auth-rbac.js';

export function createWorkspacesRouter(deps: AppDeps): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use('*', requireAuth(deps));

  router.get('/', async (c) => {
    const authUser = c.get('authUser');
    const rows = await deps.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        role: memberships.role,
        createdAt: workspaces.createdAt,
      })
      .from(memberships)
      .innerJoin(workspaces, eq(memberships.workspaceId, workspaces.id))
      .where(eq(memberships.userId, authUser.id))
      .orderBy(asc(workspaces.createdAt));

    return c.json({
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        role: row.role,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  });

  router.post(
    '/',
    zValidator('json', createWorkspaceSchema, (result) => {
      if (!result.success) {
        throw new AppError({
          code: 'VALIDATION_ERROR',
          statusCode: 400,
          message: result.error.issues[0]?.message ?? 'Invalid workspace payload',
        });
      }
    }),
    async (c) => {
      const authUser = c.get('authUser');
      const sessionId = c.get('sessionId');
      const input = c.req.valid('json');
      const meta = getClientMeta(c.req.raw.headers);

      const existingSlug = await deps.db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.slug, input.slug))
        .limit(1);

      if (existingSlug[0]) {
        throw new AppError({
          code: 'CONFLICT',
          statusCode: 409,
          message: `Workspace slug '${input.slug}' is already in use`,
        });
      }

      const workspaceId = randomUUID();
      const created = await deps.db.transaction(async (tx) => {
        const [ws] = await tx
          .insert(workspaces)
          .values({
            id: workspaceId,
            name: input.name,
            slug: input.slug,
          })
          .returning();

        await tx.insert(memberships).values({
          id: randomUUID(),
          workspaceId,
          userId: authUser.id,
          role: 'owner',
        });

        await tx
          .update(session)
          .set({ activeOrganizationId: workspaceId })
          .where(eq(session.id, sessionId));

        return ws;
      });

      await recordAuditLog(deps.db, {
        workspaceId,
        actorUserId: authUser.id,
        actorRole: 'owner',
        action: 'workspace.created',
        targetType: 'workspace',
        targetId: workspaceId,
        outcome: 'success',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { slug: input.slug, name: input.name },
      });

      return c.json(
        {
          id: created?.id ?? workspaceId,
          name: input.name,
          slug: input.slug,
          role: 'owner',
          createdAt: (created?.createdAt ?? new Date()).toISOString(),
        },
        201,
      );
    },
  );

  router.get(
    '/:workspaceId/members',
    requireWorkspacePermission(deps, 'member:read'),
    async (c) => {
      const ws = c.get('workspace');
      const rows = await deps.db
        .select({
          id: memberships.id,
          workspaceId: memberships.workspaceId,
          userId: memberships.userId,
          name: user.name,
          email: user.email,
          role: memberships.role,
          createdAt: memberships.createdAt,
        })
        .from(memberships)
        .innerJoin(user, eq(memberships.userId, user.id))
        .where(eq(memberships.workspaceId, ws.workspaceId))
        .orderBy(asc(memberships.createdAt));

      const items: WorkspaceMemberDto[] = rows.map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        userId: row.userId,
        name: row.name,
        email: row.email,
        role: row.role as WorkspaceMemberDto['role'],
        createdAt: row.createdAt.toISOString(),
      }));

      return c.json({ items });
    },
  );

  router.post(
    '/:workspaceId/members',
    requireWorkspacePermission(deps, 'member:manage'),
    zValidator('json', addMemberByEmailSchema, (result) => {
      if (!result.success) {
        throw new AppError({
          code: 'VALIDATION_ERROR',
          statusCode: 400,
          message: result.error.issues[0]?.message ?? 'Invalid member payload',
        });
      }
    }),
    async (c) => {
      const ws = c.get('workspace');
      const authUser = c.get('authUser');
      const input = c.req.valid('json');
      const meta = getClientMeta(c.req.raw.headers);

      const targetUsers = await deps.db
        .select({ id: user.id, name: user.name, email: user.email })
        .from(user)
        .where(eq(user.email, input.email.toLowerCase()))
        .limit(1);

      const targetUser = targetUsers[0];
      if (!targetUser) {
        throw new AppError({
          code: 'NOT_FOUND',
          statusCode: 404,
          message: 'No registered user found with that email address',
        });
      }

      const existing = await deps.db
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, ws.workspaceId),
            eq(memberships.userId, targetUser.id),
          ),
        )
        .limit(1);

      if (existing[0]) {
        throw new AppError({
          code: 'CONFLICT',
          statusCode: 409,
          message: 'User is already a member of this workspace',
        });
      }

      const [created] = await deps.db
        .insert(memberships)
        .values({
          id: randomUUID(),
          workspaceId: ws.workspaceId,
          userId: targetUser.id,
          role: input.role,
        })
        .returning();

      if (!created) {
        throw new AppError({
          code: 'INTERNAL_ERROR',
          statusCode: 500,
          message: 'Failed to create workspace membership',
        });
      }

      await recordAuditLog(deps.db, {
        workspaceId: ws.workspaceId,
        actorUserId: authUser.id,
        actorRole: ws.role,
        action: 'member.added',
        targetType: 'membership',
        targetId: created.id,
        outcome: 'success',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { targetUserId: targetUser.id, role: input.role },
      });

      return c.json(
        {
          id: created.id,
          workspaceId: ws.workspaceId,
          userId: targetUser.id,
          name: targetUser.name,
          email: targetUser.email,
          role: input.role,
          createdAt: created.createdAt.toISOString(),
        },
        201,
      );
    },
  );

  router.patch(
    '/:workspaceId/members/:memberId',
    requireWorkspacePermission(deps, 'member:manage'),
    zValidator('json', updateMemberRoleSchema, (result) => {
      if (!result.success) {
        throw new AppError({
          code: 'VALIDATION_ERROR',
          statusCode: 400,
          message: result.error.issues[0]?.message ?? 'Invalid role update payload',
        });
      }
    }),
    async (c) => {
      const ws = c.get('workspace');
      const authUser = c.get('authUser');
      const memberId = c.req.param('memberId');
      const input = c.req.valid('json');
      const meta = getClientMeta(c.req.raw.headers);

      if (input.role === 'owner' && ws.role !== 'owner') {
        throw new AppError({
          code: 'FORBIDDEN',
          statusCode: 403,
          message: 'Only a workspace owner can assign the owner role',
        });
      }

      const targetRows = await deps.db
        .select()
        .from(memberships)
        .where(and(eq(memberships.id, memberId), eq(memberships.workspaceId, ws.workspaceId)))
        .limit(1);

      const target = targetRows[0];
      if (!target) {
        throw new AppError({
          code: 'NOT_FOUND',
          statusCode: 404,
          message: 'Workspace membership not found',
        });
      }

      if (target.role === 'owner' && ws.role !== 'owner') {
        throw new AppError({
          code: 'FORBIDDEN',
          statusCode: 403,
          message: 'Only an owner can modify another owner role',
        });
      }

      if (target.role === 'owner' && input.role !== 'owner') {
        const owners = await deps.db
          .select({ id: memberships.id })
          .from(memberships)
          .where(and(eq(memberships.workspaceId, ws.workspaceId), eq(memberships.role, 'owner')));
        if (owners.length <= 1) {
          throw new AppError({
            code: 'CONFLICT',
            statusCode: 409,
            message: 'Workspace must retain at least one owner',
          });
        }
      }

      const [updated] = await deps.db
        .update(memberships)
        .set({ role: input.role })
        .where(and(eq(memberships.id, memberId), eq(memberships.workspaceId, ws.workspaceId)))
        .returning();

      if (!updated) {
        throw new AppError({
          code: 'NOT_FOUND',
          statusCode: 404,
          message: 'Workspace membership not found',
        });
      }

      await recordAuditLog(deps.db, {
        workspaceId: ws.workspaceId,
        actorUserId: authUser.id,
        actorRole: ws.role,
        action: 'member.role_updated',
        targetType: 'membership',
        targetId: memberId,
        outcome: 'success',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { previousRole: target.role, newRole: input.role },
      });

      return c.json({
        id: updated.id,
        workspaceId: ws.workspaceId,
        userId: updated.userId,
        role: updated.role,
      });
    },
  );

  router.delete(
    '/:workspaceId/members/:memberId',
    requireWorkspacePermission(deps, 'member:manage'),
    async (c) => {
      const ws = c.get('workspace');
      const authUser = c.get('authUser');
      const memberId = c.req.param('memberId');
      const meta = getClientMeta(c.req.raw.headers);

      const targetRows = await deps.db
        .select()
        .from(memberships)
        .where(and(eq(memberships.id, memberId), eq(memberships.workspaceId, ws.workspaceId)))
        .limit(1);

      const target = targetRows[0];
      if (!target) {
        throw new AppError({
          code: 'NOT_FOUND',
          statusCode: 404,
          message: 'Workspace membership not found',
        });
      }

      if (target.role === 'owner') {
        if (ws.role !== 'owner') {
          throw new AppError({
            code: 'FORBIDDEN',
            statusCode: 403,
            message: 'Only an owner can remove another owner',
          });
        }
        const owners = await deps.db
          .select({ id: memberships.id })
          .from(memberships)
          .where(and(eq(memberships.workspaceId, ws.workspaceId), eq(memberships.role, 'owner')));
        if (owners.length <= 1) {
          throw new AppError({
            code: 'CONFLICT',
            statusCode: 409,
            message: 'Workspace must retain at least one owner',
          });
        }
      }

      await deps.db
        .delete(memberships)
        .where(and(eq(memberships.id, memberId), eq(memberships.workspaceId, ws.workspaceId)));

      await recordAuditLog(deps.db, {
        workspaceId: ws.workspaceId,
        actorUserId: authUser.id,
        actorRole: ws.role,
        action: 'member.removed',
        targetType: 'membership',
        targetId: memberId,
        outcome: 'success',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { removedUserId: target.userId, removedRole: target.role },
      });

      return c.json({ deleted: true });
    },
  );

  return router;
}
