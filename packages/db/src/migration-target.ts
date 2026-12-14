// Local defaults are convenient. A hosted connection inherited from .env must never opt itself in.
export function verifyMigrationTarget(connection: string, args: string[], testStack = false) {
  const url = new URL(connection);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.pathname.length < 2)
    throw Error('Invalid migration target');
  if (
    [...url.searchParams.keys()].some((k) => !['sslmode', 'application_name', 'connect_timeout'].includes(k))
  )
    throw Error('Unsupported migration connection option');
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return;
  if (
    testStack ||
    !args.includes('--confirm-target=' + url.hostname + ':' + (url.port || '5432') + url.pathname)
  )
    throw Error(
      'Remote migration blocked. Verify the target and supply --confirm-target=host:port/database explicitly.',
    );
}
