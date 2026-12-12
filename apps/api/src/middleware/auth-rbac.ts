import { and, eq, memberships, workspaces } from '@cloudpilot/db';
import { AppError, hasPermission, isWorkspaceRole, type Permission } from '@cloudpilot/shared';
import type { MiddlewareHandler } from 'hono';
import { recordAuditLog } from '../audit.js';
import type { AppDeps, AppEnv } from '../context.js';

export function getClientMeta(headers: Headers): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  return {
    ipAddress: headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
    userAgent: headers.get('user-agent') ?? null,
  };
}

export function requireAuth(deps: AppDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const session = await deps.auth.api.getSession({
      headers: c.req.raw.headers,
    });

    if (!session) {
      throw new AppError({
        code: 'UNAUTHENTICATED',
        statusCode: 401,
        message: 'Authentication required',
      });
    }

    c.set('authUser', {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
    });
    c.set('sessionId', session.session.id);

    await next();
  };
}

/**
 * Verifies workspace membership directly in PostgreSQL and enforces RBAC permission.
 */
export function requireWorkspacePermission(
  deps: AppDeps,
  permission: Permission,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const authUser = c.get('authUser');
    const workspaceId = c.req.param('workspaceId');

    if (!workspaceId) {
      throw new AppError({
        code: 'VALIDATION_ERROR',
        statusCode: 400,
        message: 'Workspace ID parameter is required',
      });
    }

    const rows = await deps.db
      .select({
        workspaceId: workspaces.id,
        workspaceName: workspaces.name,
        workspaceSlug: workspaces.slug,
        role: memberships.role,
      })
      .from(memberships)
      .innerJoin(workspaces, eq(memberships.workspaceId, workspaces.id))
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, authUser.id)))
      .limit(1);

    const membership = rows[0];
    if (!membership || !isWorkspaceRole(membership.role)) {
      const meta = getClientMeta(c.req.raw.headers);
      // Do not query or disclose whether the workspace ID exists to non-members.
      await recordAuditLog(deps.db, {
        workspaceId: null,
        actorUserId: authUser.id,
        action: 'workspace.access_denied',
        targetType: 'workspace',
        targetId: workspaceId,
        outcome: 'denied',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { requiredPermission: permission },
      });
      throw new AppError({
        code: 'FORBIDDEN',
        statusCode: 403,
        message: 'You do not have access to this workspace',
      });
    }

    if (!hasPermission(membership.role, permission)) {
      const meta = getClientMeta(c.req.raw.headers);
      await recordAuditLog(deps.db, {
        workspaceId: membership.workspaceId,
        actorUserId: authUser.id,
        actorRole: membership.role,
        action: 'rbac.permission_denied',
        targetType: 'workspace',
        targetId: membership.workspaceId,
        outcome: 'denied',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: {
          requiredPermission: permission,
          path: c.req.path,
          method: c.req.method,
        },
      });
      throw new AppError({
        code: 'FORBIDDEN',
        statusCode: 403,
        message: `Role '${membership.role}' lacks permission '${permission}'`,
        details: {
          requiredPermission: permission,
          currentRole: membership.role,
        },
      });
    }

    c.set('workspace', {
      workspaceId: membership.workspaceId,
      workspaceName: membership.workspaceName,
      workspaceSlug: membership.workspaceSlug,
      role: membership.role,
    });

    await next();
  };
}
