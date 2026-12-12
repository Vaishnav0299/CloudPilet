import { Hono } from 'hono';
import type { AppDeps, AppEnv } from '../context.js';
import { requireAuth } from '../middleware/auth-rbac.js';

export function createProvidersRouter(deps: AppDeps): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use('*', requireAuth(deps));

  router.get('/', async (c) => {
    const [descriptors, readiness] = await Promise.all([
      deps.registry.listDescriptors(),
      deps.secretStore.getRealProviderReadiness(),
    ]);
    const items = descriptors.map((item) => {
      if (!item.requiresSecureSecretStore) {
        return { ...item, secretsReady: true };
      }
      return {
        ...item,
        secretsReady: readiness.ready,
        ...(readiness.ready ? {} : { unavailableReason: readiness.reason }),
      };
    });
    return c.json({ items });
  });

  return router;
}
