/**
 * Self-seeded fixture for BOTH 024-classifications suites.
 *
 * Each spec file seeds its own Space tree through the API in `beforeAll`
 * (TestScenarioFactory) and deletes it, leaves first, in `afterAll`. The
 * classification entries hang off the Space About (FK cascade) and the
 * classification templates live in the Space's own library, so deleting the
 * Space removes everything a walk created. Nothing in these suites reads or
 * writes pre-existing stack data, so they need no shared Space, no prefix
 * sweeps and no single-worker rule.
 *
 * Personas are harness personas (`AUTH_TEST_HARNESS_PASSWORD`):
 * - editor   `spaceAdmin`  — the Space's own admin: FR-014a grants every
 *                            classification write to "whoever can edit the
 *                            Space About", and a platform admin would pass
 *                            for the wrong reason.
 * - viewer   `spaceMember` — a plain member: reads the About, edits nothing.
 * - outsider `nonSpaceMember` — not a member at all.
 *
 * The UI is reserved for what is under test; set-up data (templates, Tags,
 * entries a case only reads) is created through the API.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { addClassification, createTemplate, readSpace, TemplateKind, TestUser, UniqueIDGenerator, updateClassification, updateSpace, type GraphqlActor, type GraphqlResult, readClassificationTemplates } from '@alkemio/tests-lib';
import { ensurePersonaState } from '../fixtures/authenticated-session.fixture';
import { attachConsoleGuard, type ConsoleGuard } from './console-guard';
import { TestScenarioFactory, type OrganizationWithSpaceModel } from '../helpers/scenario.helper';

/*
 * PHOENIX port. A classification template is a Template of kind CLASSIFICATION whose body is a choice set
 * (`init.choiceSet`, settings `{ selection: 'one' | 'many' }`); its values read back as the template About's
 * `core/classification` facet. An entry is a Space `Classification`, its settings
 * `{ display_label, visible, selection, max }`. The Space's "templates set" is the space itself (templates are scoped
 * to it). Spaces cannot be deleted (PHOENIX GAP), so teardown is a no-op.
 *
 * Value identity. A choice has two identities: its `id` (a UUID, new for every copy — addClassification snapshots the
 * template's choice set under new choice ids; selections are written against these) and its local `key`
 * (`TemplateChoiceInit.key`, read back as `settings.key`), which the author sets and every copy carries verbatim.
 * The key is what workspace spec 024 calls the stable value id (FR-002c, FR-010c): `TemplateRead.values[].id` below is
 * that key, while `EntryRead.values[].id` stays the choice id a selection needs (the entry-side keys are read by
 * `entryValueKeys` in classifications.phoenix.ts). A choice written without a key answers to its own id as key
 * (phoenix internal/app/template_write.go, planTemplateChoices).
 */

export const BASE_URL = process.env.ALKEMIO_BASE_URL || 'http://localhost:3400';

export const EDITOR = TestUser.SPACE_ADMIN;
export const VIEWER = TestUser.SPACE_MEMBER;
export const OUTSIDER = TestUser.NON_SPACE_MEMBER;

export type Cardinality = 'MULTI_SELECT' | 'SINGLE_SELECT';

export type ClassificationsFixture = {
  scenario: OrganizationWithSpaceModel;
  spaceId: string;
  spaceUrl: string;
  /** Phoenix: templates are scoped to the space itself, so this is the space id. */
  templatesSetId: string;
  /** The Space's freeform Tags, seeded so the coexistence checks own them. */
  tags: string[];
  subspaceId?: string;
  subspaceUrl?: string;
};

/* ------------------------------------------------------------------ */
/* Active Space (the helpers navigate relative to it)                  */
/* ------------------------------------------------------------------ */

let activeSpaceUrl: string | undefined;

/** Point the navigation helpers at this file's own seeded Space. */
export function setActiveSpace(fixture: ClassificationsFixture) {
  activeSpaceUrl = fixture.spaceUrl;
}

export function spaceUrl(): string {
  if (!activeSpaceUrl) {
    throw new Error(
      'classifications: no seeded Space — call setActiveSpace() in beforeAll'
    );
  }
  return activeSpaceUrl;
}

/* ------------------------------------------------------------------ */
/* Lib results as the specs inspect them                               */
/* ------------------------------------------------------------------ */

export type GqlError = {
  message: string;
  code?: string;
  extensions?: { code?: string; details?: Record<string, unknown> };
};
export type GqlResult<T> = { data: T | null; errors: GqlError[] };

/** The lib actor a persona maps to; omitted = anonymous. */
const actorOf = (as?: TestUser): GraphqlActor => as ?? 'anonymous';

/** A lib `{ data } | { error }` result as the `{ data, errors[] }` shape the negatives inspect. */
export function toGqlResult<T>(result: GraphqlResult<T>): GqlResult<T> {
  return {
    data: result.data ?? null,
    errors: (result.error?.errors ?? []) as unknown as GqlError[],
  };
}

/** A set-up step that must simply work: the data, or a throw naming the errors. */
export function okOr<T>(result: GraphqlResult<T>): T {
  const { data, errors } = toGqlResult(result);
  if (errors.length > 0 || !data) {
    throw new Error(
      `GraphQL set-up call failed: ${errors.map(e => `${e.extensions?.code ?? e.code}: ${e.message}`).join(' | ') || 'no data'}`
    );
  }
  return data;
}

export type EntryRead = {
  id: string;
  displayLabel: string;
  display: boolean;
  sortOrder: number;
  cardinality: Cardinality;
  selectedValueIDs: string[];
  values: { id: string; label: string }[];
};

type PhoenixClassification = {
  id: string;
  label: string;
  settings?: { visible?: boolean | null; selection?: string | null; order?: number | null } | null;
  values: { id: string; value: string }[];
  selected: { id: string; value: string }[];
};

const toEntry = (c: PhoenixClassification, index: number): EntryRead => ({
  id: c.id,
  displayLabel: c.label,
  display: c.settings?.visible !== false,
  sortOrder: c.settings?.order ?? index,
  cardinality: c.settings?.selection === 'one' ? 'SINGLE_SELECT' : 'MULTI_SELECT',
  selectedValueIDs: c.selected.map(v => v.id),
  values: c.values.map(v => ({ id: v.id, label: v.value })),
});

/** A Space's classification entries through the read API, in the order the API returns them (legacy result shape). */
export async function readEntries(
  spaceId: string,
  as: TestUser | undefined = EDITOR
): Promise<
  GqlResult<{ lookup: { space: { about: { classifications: EntryRead[] } } } }>
> {
  const result = toGqlResult(await readSpace(spaceId, actorOf(as)));
  const node = result.data?.node as unknown as { classifications?: PhoenixClassification[] | null } | null | undefined;
  return {
    errors: result.errors,
    data: node
      ? { lookup: { space: { about: { classifications: (node.classifications ?? []).map(toEntry) } } } }
      : null,
  };
}

/** Entries as seen by the editor; throws on any error. */
export async function entriesOf(spaceId: string): Promise<EntryRead[]> {
  const res = await readEntries(spaceId, EDITOR);
  if (res.errors.length > 0 || !res.data) {
    throw new Error(`entries read failed: ${JSON.stringify(res.errors)}`);
  }
  return res.data.lookup.space.about.classifications;
}

/** Replaces an entry's selection (legacy updateClassificationEntrySelection). */
export async function selectEntryValues(entryId: string, valueIds: string[], as: TestUser = EDITOR) {
  return okOr(await updateClassification(entryId, { selected: valueIds }, as));
}

/** The Space's display name and freeform tags (legacy readSpaceAbout). */
export async function spaceAboutOf(spaceId: string, as: TestUser = EDITOR) {
  const node = okOr(await readSpace(spaceId, as)).node as unknown as {
    about: { displayName: string };
    tags: string[];
  };
  return { displayName: node.about.displayName, tags: node.tags };
}

export type TemplateRead = {
  id: string;
  profile: { displayName: string };
  classification: {
    cardinality: Cardinality;
    values: { id: string; label: string }[];
  } | null;
};

type ChoiceSetFacet = {
  choiceSet?: {
    settings?: { selection?: string | null } | null;
    values?: { id: string; value: string; sortOrder?: number; settings?: { key?: string | null } | null }[];
  };
};

/**
 * The classification templates of a library (Phoenix: of the space scope), through the API. Each value's `id` is its
 * stable value id — the choice key — not the choice's own UUID.
 */
export async function libraryTemplates(
  templatesSetId: string
): Promise<TemplateRead[]> {
  const data = okOr(
    await readClassificationTemplates(templatesSetId, EDITOR)
  ) as {
    templates: { id: string; about: { displayName: string; facets: { name: string; value: unknown }[] } }[];
  };
  return data.templates.map(t => {
    const facet = t.about.facets.find(f => f.name === 'classification')?.value;
    const set = (Array.isArray(facet) ? facet[0] : facet) as ChoiceSetFacet | undefined;
    return {
      id: t.id,
      profile: { displayName: t.about.displayName },
      classification: set?.choiceSet
        ? {
            cardinality: set.choiceSet.settings?.selection === 'one' ? 'SINGLE_SELECT' : 'MULTI_SELECT',
            // `id` is the stable value id of spec 024: the choice key (see "Value identity" above).
            values: (set.choiceSet.values ?? []).map(v => ({ id: v.settings?.key || v.id, label: v.value })),
          }
        : null,
    };
  });
}

/** Create a classification template in the Space library (set-up only — the UI create is covered by TL-04). */
export async function createTemplateApi(
  fixture: ClassificationsFixture,
  spec: {
    name: string;
    description?: string;
    cardinality?: Cardinality;
    values: string[];
  }
): Promise<TemplateRead> {
  const data = okOr(
    await createTemplate(
      {
        scope: fixture.templatesSetId,
        kind: TemplateKind.Classification,
        about: {
          displayName: spec.name,
          description: spec.description ?? `e2e024 fixture template ${spec.name}`,
        },
        init: {
          choiceSet: {
            settings: { selection: spec.cardinality === 'SINGLE_SELECT' ? 'one' : 'many' },
            values: spec.values.map((value, i) => ({ key: `v${i}`, value })),
          },
        },
      },
      EDITOR
    )
  );
  const id = data.createTemplate.node.id;
  const created = (await libraryTemplates(fixture.templatesSetId)).find(t => t.id === id);
  if (!created) throw new Error(`created template ${id} is not listed in its scope`);
  return created;
}

/** Step A through the API (set-up for cases that only read an entry). */
export async function addEntryApi(
  spaceId: string,
  templateId: string,
  displayLabel?: string
): Promise<EntryRead> {
  const before = new Set((await entriesOf(spaceId)).map(e => e.id));
  okOr(await addClassification(spaceId, templateId, EDITOR, displayLabel));
  const added = (await entriesOf(spaceId)).find(e => !before.has(e.id));
  if (!added) throw new Error(`addClassification(${spaceId}, ${templateId}) added no entry`);
  return added;
}

/* ------------------------------------------------------------------ */
/* Seed + teardown                                                     */
/* ------------------------------------------------------------------ */

/**
 * Seed one L0 Space (and, on request, one L1 subspace) with `spaceAdmin` as admin and
 * `spaceMember` as a plain member, plus two freeform Tags the suites own.
 */
export async function seedClassificationsSpace(
  name: string,
  { subspace = false }: { subspace?: boolean } = {}
): Promise<ClassificationsFixture> {
  const runId = UniqueIDGenerator.getID();
  const scenario = await TestScenarioFactory.createBaseScenario({
    name,
    space: {
      collaboration: { addTutorialCallouts: false },
      community: {
        admins: [EDITOR],
        members: [EDITOR, VIEWER],
      },
      ...(subspace
        ? {
            subspace: {
              collaboration: { addTutorialCallouts: false },
              community: { admins: [EDITOR], members: [EDITOR] },
            },
          }
        : {}),
    },
  });
  const spaceUrlValue = `${BASE_URL}/${scenario.space.nameId}`;
  const fixture: ClassificationsFixture = {
    scenario,
    spaceId: scenario.space.id,
    spaceUrl: spaceUrlValue,
    templatesSetId: scenario.space.id,
    tags: [`e2e024-innovation-${runId}`, `e2e024-sustainability-${runId}`],
    ...(subspace
      ? {
          subspaceId: scenario.subspace.id,
          subspaceUrl: `${spaceUrlValue}/challenges/${scenario.subspace.nameId}`,
        }
      : {}),
  };
  okOr(await updateSpace(fixture.spaceId, { tags: fixture.tags }, TestUser.GLOBAL_ADMIN));
  return fixture;
}

/** PHOENIX GAP: spaces cannot be deleted; the seeded tree stays (its handle is run-unique). */
export async function teardownClassificationsSpace(
  _fixture: ClassificationsFixture | undefined
): Promise<void> {
  await TestScenarioFactory.cleanUpBaseScenario();
}

/* ------------------------------------------------------------------ */
/* Browser personas                                                    */
/* ------------------------------------------------------------------ */

/** Harness identity of a persona (TestUserManager's own `${user}@alkem.io` rule); usable before the user map is populated. */
export const emailOf = (user: TestUser) => `${user}@alkem.io`;

/** The CRD redesign is flag-gated; pin it so a stale session never lands on the legacy UI. */
export async function pinCrd(context: BrowserContext) {
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('alkemio-crd-enabled', 'true');
    } catch {
      /* storage unavailable — the persisted session flag still applies */
    }
  });
}

/** One isolated, already-authenticated context per persona, with the console guard attached. */
export async function openPersona(
  browser: Browser,
  user: TestUser
): Promise<{ context: BrowserContext; page: Page; guard: ConsoleGuard }> {
  const context = await browser.newContext({
    storageState: await ensurePersonaState(browser, emailOf(user)),
    viewport: { width: 1920, height: 1080 },
  });
  await pinCrd(context);
  const page = await context.newPage();
  return { context, page, guard: attachConsoleGuard(page) };
}
