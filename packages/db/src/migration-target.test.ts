import { expect, it } from 'vitest';
import { verifyMigrationTarget } from './migration-target.js';
it('blocks implicit remote database selection and connection overrides', () => {
  const remote = 'postgresql://db.example.com:6543/cloud';
  expect(() => verifyMigrationTarget(remote, [])).toThrow('Remote migration blocked');
  expect(() => verifyMigrationTarget(remote, ['--confirm-target=wrong:6543/cloud'])).toThrow();
  const explicit = ['--confirm-target=db.example.com:6543/cloud'];
  expect(() => verifyMigrationTarget(remote, explicit, true)).toThrow();
  expect(() => verifyMigrationTarget(remote, explicit)).not.toThrow();
  expect(() => verifyMigrationTarget('postgresql://127.0.0.1:5433/test?host=db.example.com', [])).toThrow();
  expect(() => verifyMigrationTarget('postgresql://127.0.0.1:5433/test', [], true)).not.toThrow();
});
