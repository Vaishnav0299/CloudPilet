import { organizationClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

// In development Vite proxies /api, keeping the session cookie on the console's host.
const baseURL = import.meta.env.DEV
  ? window.location.origin
  : import.meta.env.VITE_API_URL || window.location.origin;

export const authClient = createAuthClient({
  baseURL,
  plugins: [organizationClient()],
});

export const { useSession } = authClient;
