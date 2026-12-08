import { readFileSync } from 'node:fs';
import { createAgent, createDocument, DocType, PhoenixErrorCode, PlatformRole, registerTestUser, setPlatformRoles, TestUser, UniqueIDGenerator } from '@alkemio/tests-lib';
import {
  collaboraFixtures,
  createCollaboraContributionCallout,
  createCollaboraFramingCallout,
  getCollaboraEditorUrl,
  getCollaboraEditorUrlNoAuth,
  getCollaboraServiceAvailable,
  grantOfficeDocuments,
  importCollaboraDocument,
  readOfficeDocument,
  replaceCollaboraDocument,
} from './collabora.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel, SpacePrivacyMode } from '@alkemio/tests-lib/legacy/scenario';

/**
 * Collabora document surface — regression cover for server#6360 (feature 110-collabora-editor-url-latency).
 *
 * Phoenix: a Collabora document is an office `Document` (engine `wopi`); its editor URL is `openDocument`'s WOPI
 * session; replacing it is `requestUpload(REPLACE_CONTENT)` + PUT; importing is `createDocument({ file })`. See
 * collabora.request.params.ts. Rules: docs/qa/server-rebuild/knowledge/collabora.md.
 */

const uniqueId = UniqueIDGenerator.getID();

/**
 * Regression ceiling, not the SC-001 acceptance threshold.
 *
 * SC-001 accepts on a p95 below 1 s measured on the APM `CollaboraEditorUrl`
 * transaction in production. This is a client-side round trip on a test
 * environment — it includes network and a possible cold WOPI discovery fetch
 * (cached 12 h), so a 1 s assertion here would be flaky and would not mean what
 * SC-001 means. 5 s is the spec's own all-outcomes alarm line: the regression
 * put every open at 5–8 s, and zero transactions exceeded 5 s in the 46 days
 * before it.
 */
const EDITOR_URL_BUDGET_MS = Number(
  process.env.COLLABORA_EDITOR_URL_BUDGET_MS ?? 5000
);

let baseScenario: OrganizationWithSpaceModel;

/** Level-zero space, document attached through callout framing. */
let framingDocumentId = '';
/** Level-zero space, document attached through a callout contribution. */
let contributionDocumentId = '';
/** L2 subspace (subsubspace) — must still attribute to the L0 root. */
let subsubspaceDocumentId = '';
/** Callout used as the import target. */
let importTargetCalloutId = '';

const scenarioConfig: TestScenarioConfig = {
  name: 'collabora-editor-url',
  space: {
    // Private so the "no access" assertion is deterministic.
    settings: { privacy: { mode: SpacePrivacyMode.Private } },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_MEMBER, TestUser.SPACE_ADMIN],
    },
    subspace: {
      community: {
        admins: [TestUser.SUBSPACE_ADMIN],
        members: [TestUser.SUBSPACE_MEMBER, TestUser.SUBSPACE_ADMIN],
      },
      subspace: {
        community: {
          admins: [TestUser.SUBSUBSPACE_ADMIN],
          members: [TestUser.SUBSUBSPACE_MEMBER, TestUser.SUBSUBSPACE_ADMIN],
        },
      },
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);

  // Office documents need the space flag (legacy plan SPACE_FEATURE_OFFICE_DOCUMENTS). Granted on every level: the
  // flag is evaluated on the space that holds the document.
  for (const space of [baseScenario.space, baseScenario.subspace, baseScenario.subsubspace]) {
    await grantOfficeDocuments(space.id);
  }

  framingDocumentId = (await createCollaboraFramingCallout(baseScenario.space.id, `collabora-framing-l0-${uniqueId}`)).documentId;

  const contribution = await createCollaboraContributionCallout(baseScenario.space.id, `collabora-contribution-l0-${uniqueId}`);
  contributionDocumentId = contribution.documentId;
  importTargetCalloutId = contribution.calloutId;

  subsubspaceDocumentId = (
    await createCollaboraFramingCallout(baseScenario.subsubspace.id, `collabora-framing-l2-${uniqueId}`)
  ).documentId;
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('collaboraEditorUrl - resolves without waiting on analytics', () => {
  test.each`
    attachment        | documentIdRef
    ${'framing'}      | ${() => framingDocumentId}
    ${'contribution'} | ${() => contributionDocumentId}
  `(
    'returns the editor URL for a $attachment-attached document',
    async ({ documentIdRef }: { documentIdRef: () => string }) => {
      const response = await getCollaboraEditorUrl(documentIdRef());

      expect(response.errors).toBeUndefined();
      expect(response.result?.editorUrl).toEqual(expect.any(String));
      expect(response.result?.editorUrl.length).toBeGreaterThan(0);
      // 0 means "does not expire"; any other value is an absolute epoch-ms.
      expect(response.result?.accessTokenTTL).toEqual(expect.any(Number));
    }
  );

  test('returns the editor URL for a document in an L2 subspace', async () => {
    // The ownership lookup walks contribution/framing -> calloutsSet -> the
    // level-zero space. A document three levels down is the case where a
    // wrong lookup would silently attribute to the wrong space.
    const response = await getCollaboraEditorUrl(subsubspaceDocumentId);

    expect(response.errors).toBeUndefined();
    expect(response.result?.editorUrl).toEqual(expect.any(String));
  });

  test.each`
    attachment          | documentIdRef
    ${'framing'}        | ${() => framingDocumentId}
    ${'contribution'}   | ${() => contributionDocumentId}
    ${'L2 subspace'}    | ${() => subsubspaceDocumentId}
  `(
    'resolves a $attachment document well inside the regression ceiling',
    async ({ documentIdRef }: { documentIdRef: () => string }) => {
      const response = await getCollaboraEditorUrl(documentIdRef());

      expect(response.errors).toBeUndefined();
      // Surfaced so a slow-but-passing run is still visible in the report.
       
      console.log(
        `collaboraEditorUrl round trip: ${response.elapsedMs} ms (ceiling ${EDITOR_URL_BUDGET_MS} ms)`
      );
      expect(response.elapsedMs).toBeLessThan(EDITOR_URL_BUDGET_MS);
    }
  );

  test('issues an independent result per call, with no shared state', async () => {
    const [first, second] = await Promise.all([
      getCollaboraEditorUrl(framingDocumentId),
      getCollaboraEditorUrl(framingDocumentId),
    ]);

    expect(first.errors).toBeUndefined();
    expect(second.errors).toBeUndefined();
    expect(first.result?.editorUrl).toEqual(expect.any(String));
    expect(second.result?.editorUrl).toEqual(expect.any(String));
  });
});

describe('collaboraEditorUrl - a document with no owning Space', () => {
  /**
   * The acceptance case behind FR-003 and the spec's "document with no owning
   * space" edge case: the ownership lookup raises EntityNotFoundException, the
   * lifecycle subscriber catches and logs it, and the user is unaffected.
   *
   * If this returns an error, analytics failure is reaching the caller — the
   * exact coupling the feature removed.
   */
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): an office document cannot exist outside a Space. A virtual
  // contributor with its own knowledge base can be created (`createAgent`, knowledgeSource `owned`) and takes a memo
  // (`createDocument(parent: <vc>, RICHTEXT)` succeeds), but `createDocument(parent: <vc>, OFFICE_TEXT)` answers
  // ENTITLEMENT: office documents are a space feature (`space-flag-office-documents`), and a space plan is refused on
  // a virtual contributor ("plan scope does not match assignment target"). So there is no Collabora document without
  // an owning Space to open.
  test.skip('opens normally even though attribution cannot resolve a Space', async () => {
    const host = await registerTestUser({ prefix: 'collabora-kb-host' });
    const self = { session: host.session };
    expect((await setPlatformRoles(host.id, [PlatformRole.FEATURE_BETA_TESTER], TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    const vc = await createAgent(host.accountId, { displayName: `collabora-kb-vc-${uniqueId}`, knowledgeSource: 'owned' }, self);
    expect(vc.error, JSON.stringify(vc.error)).toBeUndefined();
    const document = await createDocument({ parent: vc.data!.createAgent.node.id, displayName: `collabora-kb-${uniqueId}`, docType: DocType.OfficeText }, self);
    expect(document.error, JSON.stringify(document.error)).toBeUndefined();
    const knowledgeBaseDocumentId = document.data!.createDocument.node.id;

    const response = await getCollaboraEditorUrl(knowledgeBaseDocumentId, self);

    expect(response.errors).toBeUndefined();
    expect(response.result?.editorUrl).toEqual(expect.any(String));
    expect(response.elapsedMs).toBeLessThan(EDITOR_URL_BUDGET_MS);
  });
});

describe('collaboraEditorUrl - authorization', () => {
  test('is refused without authentication', async () => {
    const response = await getCollaboraEditorUrlNoAuth(framingDocumentId);

    expect(response.result).toBeUndefined();
    // A document the caller may not read reads as NOT_FOUND (FC-D36).
    expect(response.errors?.[0]?.code).toBe(PhoenixErrorCode.NOT_FOUND);
  });

  test('is refused for a user with no access to the space', async () => {
    const response = await getCollaboraEditorUrl(
      framingDocumentId,
      TestUser.NON_SPACE_MEMBER
    );

    expect(response.result).toBeUndefined();
    expect(response.errors?.[0]?.code).toBe(PhoenixErrorCode.NOT_FOUND);
  });

  test('is allowed for a space member', async () => {
    const response = await getCollaboraEditorUrl(
      framingDocumentId,
      TestUser.SPACE_MEMBER
    );

    expect(response.errors).toBeUndefined();
    expect(response.result?.editorUrl).toEqual(expect.any(String));
  });
});

describe('collaboraServiceAvailable - the side-effect-free control', () => {
  /**
   * Documented as issuing no token and recording no analytics. It is the
   * negative control for the analytics paths: if the reporter fires for this
   * query, something is publishing lifecycle events too eagerly.
   */
  test('answers the health check without issuing a token', async () => {
    const response = await getCollaboraServiceAvailable(framingDocumentId);

    expect(response.error).toBeUndefined();
    expect(typeof response.data?.node?.saveServiceAvailable).toEqual('boolean');
  });
});

describe('replaceCollaboraDocument - publishes only after persistence', () => {
  test('swaps the backing file and applies the new display name', async () => {
    const newName = `collabora-replaced-${uniqueId}`;
    const before = await readOfficeDocument(framingDocumentId);

    const response = await replaceCollaboraDocument(collaboraFixtures.replacement, framingDocumentId, newName);
    const replaced = response.data?.replaceCollaboraDocument?.document;

    expect(response.errors).toBeUndefined();
    // Identity is preserved in place — same document, same content file row, new bytes and a new content version.
    expect(replaced?.id).toEqual(framingDocumentId);
    expect(replaced?.contentFile?.id).toEqual(before.data?.node?.contentFile?.id);
    expect(replaced?.contentVersion).toBe((before.data?.node?.contentVersion ?? 0) + 1);
    expect(replaced?.contentFile?.mime).toBe('application/vnd.oasis.opendocument.text');
    expect(replaced?.contentFile?.size).toBe(readFileSync(collaboraFixtures.replacement).length);
    // PHOENIX GAP (name part only): a post's content document has no About of its own (`about: null`) and the content
    // file's `name` answers null, so the display name sent with REPLACE_CONTENT cannot be read back.
  });

  test('the document still opens after being replaced', async () => {
    const response = await getCollaboraEditorUrl(framingDocumentId);

    expect(response.errors).toBeUndefined();
    expect(response.result?.editorUrl).toEqual(expect.any(String));
  });

  test('refuses a replacement that is not an allowed OfficeDocs format', async () => {
    // Ordering guard: a refused replace must fail loudly AND leave the
    // document untouched. A record for a write that never happened would
    // inflate analytics — publication happens only after persistence succeeds.
    const response = await replaceCollaboraDocument(
      collaboraFixtures.invalid,
      contributionDocumentId,
      `should-not-apply-${uniqueId}`
    );

    expect(response.errors).toBeDefined();
    expect(response.data?.replaceCollaboraDocument).toBeFalsy();

    const after = await readOfficeDocument(contributionDocumentId);
    expect(after.data?.node?.about?.displayName).not.toEqual(`should-not-apply-${uniqueId}`);
    expect(after.data?.node?.docType).toBe('OFFICE_TEXT');
  });
});

describe('importCollaboraDocument - attaches an uploaded file', () => {
  test('creates a contribution carrying the imported document', async () => {
    const displayName = `collabora-imported-${uniqueId}`;

    const response = await importCollaboraDocument(
      collaboraFixtures.import,
      importTargetCalloutId,
      displayName
    );

    const contribution = response.data?.importCollaboraDocument as
      | {
          id?: string;
          collaboraDocument?: {
            id?: string;
            documentType?: string;
            profile?: { displayName?: string };
          };
        }
      | undefined;

    expect(response.errors).toBeUndefined();
    expect(contribution?.id).toEqual(expect.any(String));
    expect(contribution?.collaboraDocument?.id).toEqual(expect.any(String));
    expect(contribution?.collaboraDocument?.profile?.displayName).toEqual(
      displayName
    );
    // On the upload path the type is sniffed from the file, not taken from
    // input — an .odt must land as WORDPROCESSING.
    expect(contribution?.collaboraDocument?.documentType).toEqual(
      'OFFICE_TEXT'
    );
  });

  test('the imported document opens through the editor URL', async () => {
    const imported = await importCollaboraDocument(
      collaboraFixtures.import,
      importTargetCalloutId,
      `collabora-imported-openable-${uniqueId}`
    );
    const documentId = (
      imported.data?.importCollaboraDocument as
        | { collaboraDocument?: { id?: string } }
        | undefined
    )?.collaboraDocument?.id;

    expect(documentId).toEqual(expect.any(String));

    const response = await getCollaboraEditorUrl(documentId as string);

    expect(response.errors).toBeUndefined();
    expect(response.result?.editorUrl).toEqual(expect.any(String));
    expect(response.elapsedMs).toBeLessThan(EDITOR_URL_BUDGET_MS);
  });

  test('derives the title from the filename when none is supplied', async () => {
    const response = await importCollaboraDocument(
      collaboraFixtures.import,
      importTargetCalloutId
    );

    const displayName = (
      response.data?.importCollaboraDocument as
        | { collaboraDocument?: { profile?: { displayName?: string } } }
        | undefined
    )?.collaboraDocument?.profile?.displayName;

    expect(response.errors).toBeUndefined();
    // Filename with the extension stripped.
    expect(displayName).toEqual('collabora-import');
  });
});
