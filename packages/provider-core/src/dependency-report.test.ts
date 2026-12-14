import { expect, it } from 'vitest';
import { normalizeDependencyReport } from './dependency-report.js';
it('selects only advisory fields from an offline Trivy fixture', () => {
  const record = {
    PkgName: '@example/fixture',
    InstalledVersion: '1.0.0',
    VulnerabilityID: 'CVE-2000-0000',
    FixedVersion: '1.0.1, 2.0.0',
    Severity: 'HIGH',
    Description: 'sensitive',
  };
  expect(
    normalizeDependencyReport({ Results: [{ Vulnerabilities: [record], Secrets: ['sensitive'] }] }),
  ).toEqual([
    {
      packageName: '@example/fixture',
      installedVersion: '1.0.0',
      advisory: 'CVE-2000-0000',
      severity: 'high',
      fixedVersions: ['1.0.1', '2.0.0'],
    },
  ]);
  expect(() =>
    normalizeDependencyReport({ Results: [{ Vulnerabilities: [{ ...record, PkgName: 'Bearer secret' }] }] }),
  ).toThrow();
});
