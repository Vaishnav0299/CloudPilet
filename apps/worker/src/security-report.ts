import { lstat, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeDependencyReport } from '@cloudpilot/provider-core';

async function main() {
  const root = await realpath(fileURLToPath(new URL('../../../', import.meta.url)));
  const target = resolve(root, 'build/security/trivy.json');
  const file = await lstat(target);
  if (!file.isFile() || file.size > 2 * 1024 * 1024 || (await realpath(target)) !== target) throw Error();
  const results = normalizeDependencyReport(JSON.parse(await readFile(target, 'utf8')));
  console.log(JSON.stringify(results, null, 2));
}
main().catch(() => {
  console.error(
    'Expected an approved local Trivy vulnerability report at build/security/trivy.json (maximum 2 MiB).',
  );
  process.exitCode = 1;
});
