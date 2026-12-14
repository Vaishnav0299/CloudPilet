import { z } from 'zod';

// Offline vulnerability records only. Never ingest scanner output sections containing source or secret matches.
const version = z
  .string()
  .max(100)
  .regex(/^[A-Za-z0-9.+:_~-]+$/);
const record = z.object({
  PkgName: z
    .string()
    .max(160)
    .regex(/^@?[A-Za-z0-9_.+-]+(?:\/[A-Za-z0-9_.+-]+)*$/),
  InstalledVersion: version,
  VulnerabilityID: z
    .string()
    .max(80)
    .regex(/^(?:CVE|GHSA|OSV|GO|RUSTSEC|ALAS|DSA|USN)-[A-Za-z0-9-]+$/),
  Severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']),
  FixedVersion: z.string().max(300).optional(),
});
const trivy = z.object({
  Results: z.array(z.object({ Vulnerabilities: z.array(record).max(2000).optional() })).max(200),
});
export function normalizeDependencyReport(input: unknown) {
  const report = trivy.parse(input);
  return report.Results.flatMap((r) =>
    (r.Vulnerabilities ?? []).map((v) => ({
      packageName: v.PkgName,
      installedVersion: v.InstalledVersion,
      advisory: v.VulnerabilityID,
      severity: v.Severity.toLowerCase(),
      fixedVersions: v.FixedVersion
        ? z
            .array(version)
            .max(20)
            .parse(v.FixedVersion.split(',').map((value) => value.trim()))
        : [],
    })),
  );
}
