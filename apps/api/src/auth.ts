import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { schema, type Database } from '@cloudpilot/db';
import { betterAuth } from 'better-auth';
import { organization } from 'better-auth/plugins';
import { createAccessControl } from 'better-auth/plugins/access';
import { adminAc, defaultStatements, ownerAc } from 'better-auth/plugins/organization/access';

const statement = {
  ...defaultStatements,
  cloudAccount: ['read', 'onboard', 'validate', 'sync', 'disconnect'],
  resource: ['read'],
  syncRun: ['read'],
  auditLog: ['read'],
} as const;

export const accessControl = createAccessControl(statement);

export const workspaceRoles = {
  owner: accessControl.newRole({
    ...ownerAc.statements,
    cloudAccount: ['read', 'onboard', 'validate', 'sync', 'disconnect'],
    resource: ['read'],
    syncRun: ['read'],
    auditLog: ['read'],
  }),
  admin: accessControl.newRole({
    ...adminAc.statements,
    cloudAccount: ['read', 'onboard', 'validate', 'sync', 'disconnect'],
    resource: ['read'],
    syncRun: ['read'],
    auditLog: ['read'],
  }),
  operator: accessControl.newRole({
    organization: [],
    member: [],
    invitation: [],
    team: [],
    ac: ['read'],
    cloudAccount: ['read', 'validate', 'sync'],
    resource: ['read'],
    syncRun: ['read'],
    auditLog: [],
  }),
  viewer: accessControl.newRole({
    organization: [],
    member: [],
    invitation: [],
    team: [],
    ac: ['read'],
    cloudAccount: ['read'],
    resource: ['read'],
    syncRun: ['read'],
    auditLog: [],
  }),
};

export interface CreateAuthOptions {
  db: Database;
  secret: string;
  baseUrl: string;
  trustedOrigins: string[];
}

export function createAuth(options: CreateAuthOptions) {
  return betterAuth({
    database: drizzleAdapter(options.db, {
      provider: 'pg',
      schema: {
        ...schema,
        organization: schema.workspaces,
        member: schema.memberships,
        invitation: schema.invitations,
      },
    }),
    secret: options.secret,
    baseURL: options.baseUrl,
    trustedOrigins: options.trustedOrigins,
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
    },
    plugins: [
      organization({
        ac: accessControl,
        roles: workspaceRoles,
        creatorRole: 'owner',
        schema: {
          organization: {
            modelName: 'workspaces',
          },
          member: {
            modelName: 'memberships',
            fields: {
              organizationId: 'workspaceId',
            },
          },
          invitation: {
            modelName: 'invitations',
            fields: {
              organizationId: 'workspaceId',
            },
          },
        },
      }),
    ],
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
