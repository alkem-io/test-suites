/**
 * Template file repair (adminRepairTemplateFiles) on Phoenix.
 *
 * PHOENIX GAP (whole file): Phoenix serves no `adminRepairTemplateFiles` mutation (none in
 * phoenix/internal/adapter/graphql/schema/*.graphql; admin.graphql has no repair operation). The repair existed to
 * copy files a template's description referenced from another bucket; Phoenix re-homes a template's files in one
 * atomic aggregate write (FC TFC9) and keeps every blob (S27-BLOBS-NEVER-ERASED), so there is nothing to repair.
 * The fixture (a template with a foreign file reference) also needs deleteTemplate, which Phoenix lacks.
 * Titles kept so the rule list survives.
 */
describe('TF-1 — non-operations callers are refused', () => {
  // PHOENIX GAP: no adminRepairTemplateFiles.
  test.skip.each([
    ['a', 'anonymous'],
    ['b', 'registered user with no platform role'],
    ['c', "admin of the template's own space"],
  ] as const)('TF-1 row %s — %s cannot run the repair', async () => {});

  // PHOENIX GAP: no adminRepairTemplateFiles.
  test.skip('TF-1 ctl — Platform Operations Admin is allowed (positive control)', async () => {});
});

describe('TF-2 — dry run reports the documented shape and changes nothing', () => {
  // PHOENIX GAP: no adminRepairTemplateFiles.
  test.skip('TF-2 — counts: one template scanned, one with foreign files, nothing copied', () => {});
  // PHOENIX GAP: no adminRepairTemplateFiles.
  test.skip('TF-2 — the foreign reference is reported with its documented fields, not copied', () => {});
  // PHOENIX GAP: no adminRepairTemplateFiles.
  test.skip('TF-2 — the dead reference is reported as a missing file', () => {});
  // PHOENIX GAP: no adminRepairTemplateFiles.
  test.skip('TF-2 — omitting dryRun is a dry run and reports exactly what run 1 did', () => {});
  // PHOENIX GAP: no adminRepairTemplateFiles.
  test.skip('TF-2 — the template text is byte-for-byte unchanged (independent read-back)', () => {});
});
