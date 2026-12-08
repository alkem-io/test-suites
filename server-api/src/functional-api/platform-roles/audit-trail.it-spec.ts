/**
 * Reading the audit trail (workspace#027 FR-028, SC-014; capability row A19).
 *
 * The rule:
 *  - T1: Platform Audit Reader ALONE reads the trail, on every surface that serves it. The roles that perform audited
 *    actions (Roles Admin, Users Admin, …) must not read the trail of their own work. Personal data stays masked.
 *  - T2: nobody writes, alters or deletes an audit record through the API.
 *
 * Phoenix serves the trail on two surfaces: the query `auditEntries(subject, initiator, category, …)` and the MCP tool
 * `analyze_audit_log` on `/rest/mcp` (reached with an API key the caller mints for itself; the key acts as its
 * holder). The two legacy GraphQL fields (`latestUserEmailChangeAuditEntry`, `userEmailChangeAuditEntries`) are that
 * one query filtered by subject and category.
 *
 * Fixture: a throwaway user whose login e-mail a throwaway Users Admin changes once, so each surface has KNOWN
 * records to return, with an e-mail address in them to mask. API key secrets are never logged by this file.
 */
import { adminChangeEmail, ApiKeyScope, errorCode, execute, mintApiKey, revokeApiKey, PlatformRole as Role, testConfig, TestUser, type GraphqlActor } from '@alkemio/tests-lib';
import { PLATFORM_ROLES } from './capabilities.data';
import type { PlatformRole } from './capabilities.data';
import { plainUser, platformUser, type Person } from '../_support/platform-users';
import { auditTrail, readAudit } from './_support/audit-assertions';
import { REFUSED, roleUser, roleUserId, unseeded } from './lists-audit.support';

const ADMIN = TestUser.GLOBAL_ADMIN;
const READER = 'PLATFORM_AUDIT_READER';
const OTHERS = PLATFORM_ROLES.filter(role => role !== READER);
const EMAIL_CHANGE = 'email_change';

// ---------------------------------------------------------------- the MCP tool
const MCP = `${testConfig.baseUrl}/rest/mcp`;
const minted: { id: string; actor: GraphqlActor }[] = [];

/** The role user mints a key for itself; the secret stays inside this closure. */
const auditToolAs = async (role: PlatformRole, subject: string): Promise<{ isError: boolean; text: string }> => {
  const actor = roleUser(role);
  const key = await mintApiKey({ actor: roleUserId(role), name: `audit-trail ${role}`, scopes: [ApiKeyScope.Read, ApiKeyScope.Tools] }, actor);
  if (key.error) throw new Error(`mintApiKey as ${role}: ${JSON.stringify(key.error)}`);
  minted.push({ id: key.data.mintApiKey.key.id, actor });
  const response = await fetch(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${key.data.mintApiKey.plaintext}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'analyze_audit_log', arguments: { action: 'user_history', subjectUserId: subject, includeDetails: true } },
    }),
  });
  expect(response.status).toBe(200);
  const { result } = (await response.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  return { isError: result.isError === true, text: result.content.map(part => part.text).join('\n') };
};

let subject: Person;
let changer: Person;
let oldEmail: string;
let newEmail: string;

beforeAll(async () => {
  subject = await plainUser('pr-t1');
  changer = await platformUser('pr-t1-changer', Role.USERS_ADMIN);
  oldEmail = subject.email.toLowerCase();
  newEmail = `pr-t1-changed-${Date.now().toString(36)}@${oldEmail.split('@')[1]}`;
  const changed = await adminChangeEmail(
    { user: subject.id, email: newEmail, reason: 'platform-roles audit-trail fixture', approver: { name: 'Fixture Approver', role: 'Organization Administrator', organization: 'Alkemio' } },
    changer.actor
  );
  if (changed.error) throw new Error(`adminChangeEmail: ${JSON.stringify(changed.error)}`);
});

afterAll(async () => {
  await Promise.all(minted.map(key => revokeApiKey(key.id, key.actor).catch(() => undefined)));
});

describe('T1.audit-reader-alone', () => {
  test('positive: Audit Reader reads the e-mail change of the known user, with the addresses masked', async () => {
    const entries = await auditTrail({ subject: subject.id, category: EMAIL_CHANGE }, roleUser(READER));

    // The change itself: asked for, then done, by the Users Admin who did it, about the user it was done to.
    const change = entries.filter(entry => entry.action === EMAIL_CHANGE);
    expect(change.map(entry => entry.outcome).sort()).toEqual(['completed', 'requested']);
    for (const entry of entries) {
      expect(entry.subject).toEqual({ id: subject.id, entityType: 'user' });
      expect(entry.initiator?.id).toBe(changer.id);
    }
    // One change is one correlated group of records.
    expect(new Set(entries.map(entry => entry.correlationId)).size).toBe(1);
    // Masked: the reader does not hold READ_USER_PII on the subject, so neither address is handed out.
    for (const entry of change) expect(entry.payload).toMatchObject({ old_email: null, new_email: null });
    const text = JSON.stringify(entries).toLowerCase();
    expect(text).not.toContain(oldEmail.split('@')[0]);
    expect(text).not.toContain(newEmail.split('@')[0]);
  });

  test('positive: Audit Reader reads the same records through the MCP tool analyze_audit_log, with the addresses masked', async () => {
    const { isError, text } = await auditToolAs(READER, subject.id);
    expect(isError, text.slice(0, 200)).toBe(false);
    const history = JSON.parse(text) as { subjectUserId: string; total: number; entries: { id: string; category: string; outcome: string; initiatorUserId: string }[] };

    // The tool answers the subject's whole trail; it is the trail the query serves.
    const viaQuery = await auditTrail({ subject: subject.id }, roleUser(READER));
    expect(history.subjectUserId).toBe(subject.id);
    expect(history.total).toBe(viaQuery.length);
    expect(history.entries.map(entry => entry.id).sort()).toEqual(viaQuery.map(entry => entry.id).sort());
    const change = history.entries.filter(entry => entry.category === EMAIL_CHANGE);
    expect(change.length).toBeGreaterThanOrEqual(2);
    for (const entry of change) expect(entry.initiatorUserId).toBe(changer.id);
    expect(text.toLowerCase()).not.toContain(oldEmail.split('@')[0]);
    expect(text.toLowerCase()).not.toContain(newEmail.split('@')[0]);
  });

  // PHOENIX GAP (seen 2026-12-08 on develop d455e66): there is no separate "latest entry" field; the newest entry is
  // the first edge of auditEntries(subject, category), behind the same gate. Its legacy cells (1 positive, 13
  // negatives) would repeat the auditEntries cells below one for one.
  test.skip('latestUserEmailChangeAuditEntry: a separate latest-entry field', () => {});

  for (const role of OTHERS) {
    // The run could not seed this role's user (global-setup.ts says why); its cells cannot be asked.
    const run = unseeded(role) ? test.skip : test;

    run(`negative: ${role} is denied the audit entries of the known user`, async () => {
      const page = await readAudit({ subject: subject.id, category: EMAIL_CHANGE }, roleUser(role));
      expect(REFUSED, JSON.stringify(page.data ?? '')).toContain(errorCode(page));
      expect((page as { partialData?: unknown }).partialData ?? null).toBeNull();
    });

    run(`negative: ${role} is refused by the MCP tool analyze_audit_log and gets no records`, async () => {
      const { isError, text } = await auditToolAs(role, subject.id);
      expect(isError).toBe(true);
      expect(text).toMatch(/^\[FORBIDDEN\] /);
      expect(text).not.toContain(subject.id);
      expect(text).not.toContain(EMAIL_CHANGE);
    });
  }

  test('negative: the Users Admin who made the change cannot read the trail of its own action', async () => {
    // (An e-mail change is read per subject: its category is served only under a subject filter.)
    const own = { subject: subject.id, initiator: changer.id };
    const page = await readAudit(own, changer.actor);
    expect(REFUSED).toContain(errorCode(page));
    // Control: the Audit Reader, asking the same question, is given those records.
    expect((await auditTrail(own, roleUser(READER))).length).toBeGreaterThanOrEqual(2);
  });
});

describe('T2.trail-is-unwritable', () => {
  /** Every write of the API that acts on "the thing with this id", pointed at an audit record. */
  const WRITES: Record<string, string> = {
    deletePost: 'mutation($id: UUID!) { deletePost(id: $id) { __typename } }',
    deleteDocument: 'mutation($id: UUID!) { deleteDocument(id: $id) { __typename } }',
    deleteFile: 'mutation($id: UUID!) { deleteFile(id: $id) { __typename } }',
    deleteLink: 'mutation($id: UUID!) { deleteLink(id: $id) { id } }',
    deleteTemplate: 'mutation($id: UUID!) { deleteTemplate(id: $id) { __typename } }',
    deleteCatalogue: 'mutation($id: UUID!) { deleteCatalogue(id: $id) { __typename } }',
    updatePost: 'mutation($id: UUID!) { updatePost(id: $id, about: { displayName: "rewritten" }) { __typename } }',
    parkActor: 'mutation($id: UUID!) { parkActor(id: $id, mode: SCRUB) { __typename } }',
    setAttribute: 'mutation($id: UUID!) { setAttribute(input: { entity: $id, namespace: "core", name: "platform_settings", value: {} }) { id } }',
  };

  test('negative: an audit record is not a thing the API can address — no write changes or removes it, for the Audit Reader or the admin persona', async () => {
    const before = await auditTrail({ subject: subject.id });
    expect(before.length).toBeGreaterThanOrEqual(2);
    const record = before.find(entry => entry.action === EMAIL_CHANGE && entry.outcome === 'completed')!;

    for (const actor of [roleUser(READER), ADMIN]) {
      // It cannot even be read as a node, by anybody.
      const node = await execute<{ node: unknown }, { id: string }>('query($id: UUID!) { node(id: $id) { id } }', { id: record.id }, actor);
      expect(node.error).toBeUndefined();
      expect(node.data!.node).toBeNull();

      for (const [name, document] of Object.entries(WRITES)) {
        const res = await execute<unknown, { id: string }>(document, { id: record.id }, actor);
        // The mutation exists and was reached (the error sits on it), and it found nothing to act on.
        expect(res.error?.errors.map(e => e.path?.[0]), name).toEqual([name]);
        expect(['NOT_FOUND', 'FORBIDDEN', 'UNAVAILABLE'], name).toContain(errorCode(res));
      }
    }

    expect(await auditTrail({ subject: subject.id })).toEqual(before);
  });

  // NOT EXPRESSIBLE on this server (seen 2026-12-08 on develop d455e66): the legacy case listed, by schema
  // introspection, every mutation that accepts or returns an audit type and expected none. Phoenix answers
  // introspection only in dev mode (internal/adapter/graphql/server.go: gqlext.Introspection is added when devMode);
  // the local stack is not, and `{ __schema { … } }` / `{ __type(name: "Mutation") { … } }` answer INTERNAL. The case
  // above is the black-box half; this one needs introspection (or the schema files) to be complete.
  test.skip('negative: no mutation accepts or returns a platform audit entry (schema introspection)', async () => {
    type TypeRef = { kind: string; name: string | null; ofType: TypeRef | null };
    type Schema = {
      __schema: {
        types: { name: string; kind: string; inputFields: { type: TypeRef }[] | null }[];
        mutationType: { fields: { name: string; type: TypeRef; args: { type: TypeRef }[] }[] };
      };
    };
    const REF = 'kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } }';
    const named = (ref: TypeRef): string => (ref.ofType ? named(ref.ofType) : (ref.name as string));

    const res = await execute<Schema, Record<string, never>>(
      `query { __schema { types { name kind inputFields { type { ${REF} } } } mutationType { fields { name type { ${REF} } args { type { ${REF} } } } } } }`,
      {},
      roleUser(READER)
    );
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();
    const schema = res.data!.__schema;

    // Every GraphQL type that projects the audit table. Exact on purpose: a new audit type must be looked at here.
    const auditTypes = schema.types.map(t => t.name).filter(name => /audit/i.test(name)).sort();
    expect(auditTypes).toEqual(['AuditEntry', 'AuditEntryConnection', 'AuditEntryEdge']);

    // An input type "accepts" an audit entry if it, or any input nested in it, is one.
    const inputs = new Map(schema.types.map(t => [t.name, t.inputFields ?? []]));
    const reaches = (type: string, seen = new Set<string>()): string[] => {
      if (seen.has(type)) return [];
      seen.add(type);
      return [type, ...(inputs.get(type) ?? []).flatMap(field => reaches(named(field.type), seen))];
    };
    const offenders = schema.mutationType.fields
      .filter(m => /audit/i.test(m.name) || auditTypes.includes(named(m.type)) || m.args.some(a => reaches(named(a.type)).some(t => auditTypes.includes(t))))
      .map(m => m.name);
    expect(schema.mutationType.fields.length).toBeGreaterThan(50);
    expect(offenders).toEqual([]);
  });
});
