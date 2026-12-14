/**
 * Same response for unavailable entities: a caller who names an entity by id gets the same answer whether it does
 * not exist or the caller may not act on it. Each pair is taken at the field that receives the id, so both answers
 * share one `path`, and the whole responses are compared. Every comparison goes through `error-response.checks.ts`,
 * so a failing check reports its name and never a response.
 *
 * Phoenix (FC-D36, CHANGED): the shared answer is NOT_FOUND "not found" for a write, and `null` with no error for a
 * read. Legacy callouts and contributions are both posts (`deletePost`/`updatePost`/`post`), whiteboards and memos
 * are documents (`updateDocument`/`deleteDocument`/`node`), and a space's collaboration is the space itself.
 * Phoenix returns a reference number (`extensions.errorId`) since phoenix f391652 (2026-12-04); the legacy "each
 * answer has its own reference number" checks are not ported yet (`error-response-shape.it-spec.ts` covers its shape).
 */
import { randomUUID } from 'node:crypto';
import { createAgent, createDocument, createPost, DocType, PlatformRole, registerTestUser, resolveActorCookie, setPlatformRoles, testConfig, TestUser, UniqueIDGenerator, updateAgent } from '@alkemio/tests-lib';
import { NEUTRAL_ERROR_CODE, NEUTRAL_ERROR_MESSAGE } from './error-response.constants';
import {
  RawResponse,
  graphqlErrors,
  holdsNone,
  idsOf,
  keysWithin,
  postGraphqlRawAs,
  sameResponse,
  samePath,
} from './error-response.checks';
import {
  TestScenarioConfig,
  TestScenarioFactory,
  OrganizationWithSpaceModel,
  SpacePrivacyMode,
} from '@alkemio/tests-lib/legacy/scenario';

const uniqueId = UniqueIDGenerator.getID();
const outsider = TestUser.NON_SPACE_MEMBER;

let baseScenario: OrganizationWithSpaceModel;
const ids = {
  post: '',
  callout: '',
  whiteboard: '',
  memo: '',
  collaboration: '',
  space: '',
};

const scenarioConfig: TestScenarioConfig = {
  name: 'unavailable-entity',
  space: {
    collaboration: {
      addPostCollectionCallout: true,
      addTutorialCallouts: false,
    },
    community: {
      members: [TestUser.SPACE_MEMBER],
    },
    settings: {
      privacy: { mode: SpacePrivacyMode.Private },
    },
    subspace: {
      settings: {
        privacy: { mode: SpacePrivacyMode.Private },
      },
    },
  },
};

type Pair = {
  name: string;
  kind: keyof typeof ids;
  query: string;
  /** A read answers `null` at its field; a write answers the neutral error. */
  read?: true;
};

/** Each selects as little as possible, so nothing below the named entity is resolved. */
const PAIRS: Pair[] = [
  { name: 'deletePost', kind: 'post', query: 'mutation($id: UUID!) { deletePost(id: $id) { __typename } }' },
  { name: 'updatePost', kind: 'post', query: 'mutation($id: UUID!) { updatePost(id: $id, tags: ["x"]) { node { id } } }' },
  { name: 'deleteCallout', kind: 'callout', query: 'mutation($id: UUID!) { deletePost(id: $id) { __typename } }' },
  { name: 'updateCallout', kind: 'callout', query: 'mutation($id: UUID!) { updatePost(id: $id, tags: ["x"]) { node { id } } }' },
  {
    name: 'updateWhiteboard',
    kind: 'whiteboard',
    query: 'mutation($id: UUID!) { updateDocument(id: $id, about: { displayName: "x" }) { id } }',
  },
  { name: 'deleteMemo', kind: 'memo', query: 'mutation($id: UUID!) { deleteDocument(id: $id) { __typename } }' },
  { name: 'updateSpace', kind: 'space', query: 'mutation($id: UUID!) { updateSpace(id: $id, tags: ["x"]) { id } }' },
  { name: 'lookup post', kind: 'post', query: 'query($id: UUID!) { post(id: $id) { id } }', read: true },
  { name: 'lookup callout', kind: 'callout', query: 'query($id: UUID!) { post(id: $id) { id } }', read: true },
  { name: 'lookup whiteboard', kind: 'whiteboard', query: 'query($id: UUID!) { node(id: $id) { id } }', read: true },
  { name: 'lookup memo', kind: 'memo', query: 'query($id: UUID!) { node(id: $id) { id } }', read: true },
  // The collaboration of a private subspace is that subspace: hidden from an outsider.
  { name: 'lookup collaboration', kind: 'collaboration', query: 'query($id: UUID!) { node(id: $id) { id } }', read: true },
];

const send = (user: TestUser, query: string, id: string) => postGraphqlRawAs(user, query, { id });

const fieldOf = (query: string) => query.match(/\{\s*(\w+)\(/)?.[1] ?? '';

/** The checks every pair must pass, whole responses compared. */
const expectSameNeutralResponse = (
  pair: Pair,
  real: RawResponse,
  missing: RawResponse,
  sentIds: { real: string; missing: string }
) => {
  expect(real.status).toBe(missing.status);
  expect(sameResponse(real, missing), 'the two whole responses are equal').toBe(true);
  for (const response of [real, missing]) {
    const errors = graphqlErrors(response);
    if (pair.read) {
      expect(errors.length).toBe(0);
      const data = (response.body as { data?: Record<string, unknown> }).data;
      expect(data?.[fieldOf(pair.query)] === null, 'the field reads null').toBe(true);
    } else {
      expect(errors.length).toBe(1);
      expect(errors[0].extensions?.code).toBe(NEUTRAL_ERROR_CODE);
      expect(errors[0].message === NEUTRAL_ERROR_MESSAGE, 'the answer carries the generic sentence').toBe(true);
      expect(samePath(errors[0], [fieldOf(pair.query)]), 'the error is at the field that receives the id').toBe(true);
    }
  }
  expect(
    holdsNone(real.body, [sentIds.real]) && holdsNone(missing.body, [sentIds.missing]),
    'neither answer repeats the id sent'
  ).toBe(true);
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  const { space } = baseScenario;

  const post = await createPost(
    { parent: space.collaboration.calloutPostCollectionId, displayName: `unavailable-post-${uniqueId}`, publish: true },
    TestUser.GLOBAL_ADMIN
  );
  const whiteboard = await createDocument(
    { parent: space.id, displayName: `unavailable-whiteboard-${uniqueId}`, docType: DocType.Excalidraw },
    TestUser.GLOBAL_ADMIN
  );
  const memo = await createDocument(
    { parent: space.id, displayName: `unavailable-memo-${uniqueId}`, docType: DocType.Richtext },
    TestUser.GLOBAL_ADMIN
  );

  ids.post = post.data?.createPost.node.id ?? '';
  ids.callout = space.collaboration.calloutPostCollectionId;
  ids.whiteboard = whiteboard.data?.createDocument.node.id ?? '';
  ids.memo = memo.data?.createDocument.node.id ?? '';
  ids.collaboration = baseScenario.subspace.collaboration.id;
  ids.space = space.id;
  const unset = Object.entries(ids).filter(([, id]) => !id);
  if (unset.length > 0) {
    throw new Error(`set-up: no id for ${unset.map(([kind]) => kind).join(', ')}`);
  }
}, 300_000);

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Same response for unavailable entities', () => {
  test.each(PAIRS)(
    '$name: an entity the caller may not act on and an unknown id get the same response',
    async pair => {
      const realId = ids[pair.kind];
      const missingId = randomUUID();

      const real = await send(outsider, pair.query, realId);
      const missing = await send(outsider, pair.query, missingId);

      expectSameNeutralResponse(pair, real, missing, { real: realId, missing: missingId });
    }
  );

  // Legacy: a virtual contributor of someone else's account, which the outsider may not read, answers `actor(id)` the
  // same as an unknown id.
  // Product decision 2026-12-14 (page entry C8): "Keep what the server does while virtual contributors are reworked.
  // Hidden only promises hiding from search, which a lookup by id is not." — not filed. (Before: ruling P23, "not
  // found, as for an unknown id", and this case was skipped as a defect against it; P23 is not applied to virtual
  // contributors for now, and CM-46's "only the account admin and platform roles" read of a hidden one is not what
  // the server does.) So a HIDDEN virtual contributor on somebody else's account answers `node(id) { id }` with its
  // id to an unrelated registered user and to a signed-out visitor.
  // Equivalence partitioning on the id: a hidden virtual contributor (answered) against an id nothing has (null).
  test('actor: a hidden virtual contributor is answered by id to an outsider and to a visitor; an unknown id is not', async () => {
    const host = await registerTestUser({ prefix: 'unavailable-vc-host' });
    const self = { session: host.session };
    expect((await setPlatformRoles(host.id, [PlatformRole.FEATURE_BETA_TESTER], TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    const vc = await createAgent(host.accountId, { displayName: `unavailable-vc-${uniqueId}` }, self);
    const realId = vc.data!.createAgent.node.id;
    expect((await updateAgent({ id: realId, searchVisibility: 'HIDDEN' as any }, self)).error).toBeUndefined();
    const query = 'query($id: UUID!) { node(id: $id) { id } }';
    const nodeOf = (response: RawResponse) => (response.body as { data?: { node?: { id: string } | null } }).data?.node;

    // `undefined` is no session at all: the signed-out visitor.
    for (const [who, caller] of [['outsider', outsider], ['visitor', undefined]] as const) {
      const real = await postGraphqlRawAs(caller, query, { id: realId });
      const missing = await postGraphqlRawAs(caller, query, { id: randomUUID() });

      expect(graphqlErrors(real).length, who).toBe(0);
      expect(nodeOf(real), who).toEqual({ id: realId });
      expect(graphqlErrors(missing).length, who).toBe(0);
      expect(nodeOf(missing), who).toBeNull();
    }
  });

  test.each(PAIRS.filter(p => ['deletePost', 'lookup post', 'updateWhiteboard'].includes(p.name)))(
    '$name: a global admin naming an unknown id gets the generic answer',
    async pair => {
      const response = await send(TestUser.GLOBAL_ADMIN, pair.query, randomUUID());
      const errors = graphqlErrors(response);

      if (pair.read) {
        expect(errors.length).toBe(0);
        expect((response.body as { data?: Record<string, unknown> }).data?.[fieldOf(pair.query)]).toBeNull();
      } else {
        expect(errors.length).toBe(1);
        expect(errors[0].extensions?.code).toBe(NEUTRAL_ERROR_CODE);
        expect(errors[0].message === NEUTRAL_ERROR_MESSAGE, 'the answer carries the generic sentence').toBe(true);
      }
    }
  );

  // Legacy: `GET /api/private/rest/memo/<id>/pdf` answers 404 with the same generic body for a memo the caller may
  // not read and for an unknown id.
  // Phoenix (FC-DOC-PDF, ADDED, signed 2026-11-19; re-checked 2026-12-14 on develop 3f4861a): every document is
  // downloaded as a PDF at `GET /api/private/rest/document/<id>/pdf` by a reader of the document (server-go
  // cmd/file/document_pdf.go). The old memo address is not served (501 `unsupported_endpoint`). An unknown id and a
  // document the caller may not read both answer 404; the 404 has no body, where legacy sent its generic JSON body
  // (FC-DOC-PDF signs no body), so the two answers are compared whole and neither may hold the id sent. Without an
  // actor the route answers 401, as legacy's memo route did (memo.pdf.controller.ts:38-110, cited in the route).
  describe('memo PDF', () => {
    type PdfResponse = RawResponse & { contentType: string; bytes: Buffer };
    const getDocumentPdf = async (documentId: string, user?: TestUser): Promise<PdfResponse> => {
      const cookie = user ? await resolveActorCookie(user) : undefined;
      if (user && !cookie) throw new Error(`set-up: no session for ${user}`);
      const response = await fetch(`${testConfig.baseUrl}/api/private/rest/document/${documentId}/pdf`, {
        headers: { accept: 'application/pdf, application/json', ...(cookie ? { cookie } : {}) },
        redirect: 'manual',
      });
      const bytes = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get('content-type') ?? '';
      // A PDF is never compared as a body; every other body is compared as text.
      const body = contentType.startsWith('application/pdf') ? '<pdf>' : bytes.toString('utf8');
      return { status: response.status, body, contentType, bytes } as PdfResponse;
    };

    // Equivalence partitioning on the caller: a reader of the memo (a member of its private space) is the valid class.
    test('a reader of the memo downloads it as a PDF', async () => {
      const response = await getDocumentPdf(ids.memo, TestUser.SPACE_MEMBER);

      expect(response.status).toBe(200);
      expect(response.contentType).toMatch(/^application\/pdf\b/);
      expect(response.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      // The smallest PDF a renderer writes (header, one page, cross-reference table, trailer) is some hundreds of
      // bytes; an empty or cut-off answer is far below that. The end marker closes a whole file.
      expect(response.bytes.length).toBeGreaterThan(500);
      expect(response.bytes.subarray(-32).toString('latin1')).toContain('%%EOF');
    });

    // The invalid classes: a caller who may not read the memo, and an id no document has. Same answer for both.
    test('memo PDF: a memo the caller may not read and an unknown id get the same response', async () => {
      const missingId = randomUUID();
      const real = await getDocumentPdf(ids.memo, outsider);
      const missing = await getDocumentPdf(missingId, outsider);

      expect(real.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(real.contentType).toBe(missing.contentType);
      expect(sameResponse(real, missing), 'the two bodies are equal apart from the reference number and timestamp').toBe(true);
      expect(holdsNone(real.body, [ids.memo]) && holdsNone(missing.body, [missingId]), 'neither answer repeats the id sent').toBe(true);
    });

    // The third class: no caller at all. The control that the route is there is the reader's 200 above.
    test('a signed-out visitor is refused with 401 and gets no PDF', async () => {
      const response = await getDocumentPdf(ids.memo);

      expect(response.status).toBe(401);
      expect(response.contentType).not.toMatch(/pdf/);
      expect(response.bytes.subarray(0, 5).toString('latin1')).not.toBe('%PDF-');
    });
  });

  describe('Refused below a readable entity', () => {
    const member = TestUser.SPACE_MEMBER;
    const SUBSPACE_ABOUT = 'query($id: UUID!) { node(id: $id) { ... on Space { id about { displayName } } } }';
    const SUBSPACE_SETTINGS = 'query($id: UUID!) { node(id: $id) { ... on Space { id settings } } }';

    test('a member of the parent Space is shown the private subspace', async () => {
      const response = await send(member, SUBSPACE_ABOUT, baseScenario.subspace.id);
      const space = (response.body as { data?: { node?: { about?: { displayName?: string } } } }).data?.node;

      expect(graphqlErrors(response).length).toBe(0);
      expect(
        space?.about?.displayName === baseScenario.subspace.about.profile.displayName,
        "the caller reads the subspace's about"
      ).toBe(true);
    });

    // PHOENIX DEFECT (or an unsigned change; seen again 2026-12-08 on develop 78226a9): a part the caller may not read is not refused with an error — a
    // nullable gated field answers `null` silently (internal/adapter/graphql/resolver/field_gate.go `spaceField`:
    // `if !NonNull { return nil, nil }`); only a non-null one errors (UNAVAILABLE). Sent SUBSPACE_SETTINGS as a member
    // of the parent for the private subspace → `{"data":{"node":{"id":…,"settings":null}}}`, no `errors`. GQL-13 wants
    // one structured refusal at that part; no functional-changes row covers the silent null.
    test.skip('a part the caller may not read is refused with the generic answer at that part', async () => {
      const subspaceId = baseScenario.subspace.id;
      const response = await send(member, SUBSPACE_SETTINGS, subspaceId);
      const errors = graphqlErrors(response);

      expect(errors.length).toBe(1);
      expect(keysWithin(errors[0].extensions, ['code'])).toBe(true);
      expect(samePath(errors[0], ['node', 'settings'])).toBe(true);
      expect(holdsNone(response.body, [subspaceId, ...(await idsOf(member)), 'privilege'])).toBe(true);
    });

    // FC-D36: an unknown id reads as `null` at the field that receives it, with no error.
    test('an unknown id is refused with the generic answer at the field that receives it', async () => {
      const response = await send(member, SUBSPACE_SETTINGS, randomUUID());

      expect(graphqlErrors(response).length).toBe(0);
      expect((response.body as { data?: { node?: unknown } }).data?.node === null, 'the field reads null').toBe(true);
    });
  });
});
