/**
 * Space classifications over Phoenix (workspace#024-classifications).
 *
 * Phoenix model (schema templates.graphql / boot.graphql):
 * - a CLASSIFICATION template is `createTemplate(scope, kind: CLASSIFICATION, init: { choiceSet: { settings,
 *   values: [{ key, value }] } })`; each value carries a caller-chosen `key` (the stable value id of the vocabulary)
 *   and gets a UUID `Choice.id`;
 * - an entry on a space is a `Classification { id, label, settings, values, selected }`, made ONLY from a template
 *   (`addClassification(space, template, label)`) and edited with `updateClassification(id, label, settings,
 *   selected)` / `removeClassification(id)`. Settings: `selection` ('many' | 'one'), `visible` (legacy `display`),
 *   `display_label`.
 * - PHOENIX GAP: there is no ad-hoc entry (`createClassificationEntry`) and no per-entry value editing; the helper
 *   below of that name builds the entry the only way Phoenix allows — a template plus `addClassification`.
 *
 * The legacy `ClassificationEntry` shape is kept (displayLabel, display, sortOrder, cardinality, selectedValueIDs,
 * values {id,label}) so the cases read the same; it is mapped from Phoenix's Classification. Results are the lib's
 * `{ data } | { error }`.
 */
import { TestUser, execute, unwrap, type GraphqlActor, type GraphqlResult } from '@alkemio/tests-lib';

export type Cardinality = 'MULTI_SELECT' | 'SINGLE_SELECT';
export type ClassificationValue = { id: string; label: string; key?: string };
export type ClassificationEntry = {
  id: string;
  displayLabel: string;
  display: boolean;
  sortOrder: number;
  cardinality: Cardinality;
  selectedValueIDs: string[];
  values: ClassificationValue[];
};

type PhoenixChoice = { id: string; value: string; sortOrder: number; settings?: { key?: string } | null };
type PhoenixClassification = {
  id: string;
  label: string;
  settings?: { selection?: string; visible?: boolean; display_label?: string } | null;
  values: PhoenixChoice[];
  selected: { id: string }[];
};

const CLASSIFICATION = 'id label settings values { id value sortOrder settings } selected { id }';

const toEntry = (c: PhoenixClassification, index: number): ClassificationEntry => ({
  id: c.id,
  displayLabel: c.settings?.display_label ?? c.label,
  display: c.settings?.visible !== false,
  sortOrder: index,
  cardinality: c.settings?.selection === 'one' ? 'SINGLE_SELECT' : 'MULTI_SELECT',
  selectedValueIDs: c.selected.map(s => s.id),
  values: [...c.values]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(v => ({ id: v.id, label: v.value, key: v.settings?.key })),
});

const mapResult = <T, U>(res: GraphqlResult<T>, f: (data: T) => U): GraphqlResult<U> =>
  res.error ? { error: res.error } : { data: f(res.data) };

type SpaceClassifications = { node: { id: string; classifications?: PhoenixClassification[] | null } | null };

/** The space's entries in their stored order (Phoenix answers them in addition order). */
export const readSpaceClassifications = async (spaceId: string, as: GraphqlActor = 'anonymous') =>
  mapResult(
    await execute<SpaceClassifications, { id: string }>(
      `query SpaceClassifications($id: UUID!) { node(id: $id) { id ... on Space { classifications { ${CLASSIFICATION} } } } }`,
      { id: spaceId },
      as
    ),
    d => (d.node?.classifications ?? []).map(toEntry)
  );

export const spaceClassificationsOf = async (spaceId: string): Promise<ClassificationEntry[]> =>
  unwrap(await readSpaceClassifications(spaceId, TestUser.SPACE_ADMIN), `classifications of ${spaceId}`);

/** Templates are scoped to the space itself in Phoenix (legacy: the space's templates set). */
export const templatesSetOfSpace = async (spaceId: string) => spaceId;

export type TemplateValueInput = { label: string; id?: string };

const slug = (label: string) =>
  label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'v';

/** Template value keys: an explicit `id`, else a slug of the label (Phoenix takes the key from the caller). */
const keysOf = (values: TemplateValueInput[]) => values.map(v => ({ key: v.id ?? slug(v.label), value: v.label }));

const selection = (cardinality: Cardinality) => (cardinality === 'SINGLE_SELECT' ? 'one' : 'many');

type TemplateCreated = { createTemplate: { node: { id: string } } };

/** Creates a CLASSIFICATION template on the space (`data.createTemplate.node.id`). */
export const createClassificationTemplate = (
  scope: string,
  displayName: string,
  values: TemplateValueInput[],
  cardinality: Cardinality = 'MULTI_SELECT',
  as: GraphqlActor = TestUser.SPACE_ADMIN
) =>
  execute<TemplateCreated, Record<string, unknown>>(
    `mutation ClassificationTemplateCreate($scope: UUID!, $about: UpdateAboutInput, $init: TemplateInitInput) {
      createTemplate(scope: $scope, kind: CLASSIFICATION, about: $about, init: $init) { node { id } }
    }`,
    {
      scope,
      about: { displayName, description: `e2e024 ${displayName}` },
      init: { choiceSet: { settings: { selection: selection(cardinality) }, values: keysOf(values) } },
    },
    as
  );

/** A template's values (key + label) as its About facet `core.classification` stores them. */
export const readClassificationTemplate = (id: string, as: GraphqlActor = TestUser.SPACE_ADMIN) =>
  execute<{ node: { id: string; about?: { facets: { name: string; value: unknown }[] } } | null }, { id: string }>(
    `query ClassificationTemplate($id: UUID!) {
      node(id: $id) { id ... on Template { about { facets(namespace: "core", names: ["classification"]) { name value } } } }
    }`,
    { id },
    as
  );

export const updateClassificationTemplateValues = (
  templateId: string,
  values: TemplateValueInput[],
  cardinality: Cardinality = 'MULTI_SELECT'
) =>
  execute<{ updateTemplate: { node: { id: string } } }, Record<string, unknown>>(
    `mutation ClassificationTemplateUpdate($id: UUID!, $init: TemplateInitInput) {
      updateTemplate(input: { id: $id, init: $init }) { node { id } }
    }`,
    { id: templateId, init: { choiceSet: { settings: { selection: selection(cardinality) }, values: keysOf(values) } } },
    TestUser.SPACE_ADMIN
  );

type AddedOnSpace = { addClassification: { node: { id: string; classifications?: PhoenixClassification[] | null } } };

/** Adds an entry copied from a template; answers the new entry (the space's last one). */
export const addClassificationEntryFromTemplate = async (
  spaceID: string,
  templateID: string,
  displayLabel?: string,
  as: GraphqlActor = TestUser.SPACE_ADMIN
) =>
  mapResult(
    await execute<AddedOnSpace, Record<string, unknown>>(
      `mutation ClassificationEntryAdd($space: UUID!, $template: UUID!, $label: String) {
        addClassification(space: $space, template: $template, label: $label) {
          node { id ... on Space { classifications { ${CLASSIFICATION} } } }
        }
      }`,
      { space: spaceID, template: templateID, label: displayLabel },
      as
    ),
    d => {
      const all = d.addClassification.node.classifications ?? [];
      return toEntry(all[all.length - 1], all.length - 1);
    }
  );

/**
 * PHOENIX GAP stand-in for the legacy ad-hoc entry: a template with the values, then `addClassification`. Failures of
 * either step come back as the result's error; the template is created by `as` too.
 */
export const createClassificationEntry = async (
  spaceID: string,
  displayLabel: string,
  values: TemplateValueInput[],
  options: { cardinality?: Cardinality; selectedValueIDs?: string[] } = {},
  as: GraphqlActor = TestUser.SPACE_ADMIN
): Promise<GraphqlResult<ClassificationEntry>> => {
  const template = await createClassificationTemplate(
    spaceID,
    `${displayLabel} template`,
    values,
    options.cardinality ?? 'MULTI_SELECT',
    as
  );
  if (template.error) return { error: template.error };
  const added = await addClassificationEntryFromTemplate(spaceID, template.data.createTemplate.node.id, displayLabel, as);
  if (added.error || !options.selectedValueIDs) return added;
  return updateClassificationEntrySelection(added.data.id, options.selectedValueIDs, as);
};

type UpdatedSpace = { updateClassification: { id: string; classifications?: PhoenixClassification[] | null } };

const updateEntry = async (
  id: string,
  args: { label?: string; settings?: Record<string, unknown>; selected?: string[] },
  as: GraphqlActor
) =>
  mapResult(
    await execute<UpdatedSpace, Record<string, unknown>>(
      `mutation ClassificationEntryUpdate($id: UUID!, $label: String, $settings: JSON, $selected: [UUID!]) {
        updateClassification(id: $id, label: $label, settings: $settings, selected: $selected) {
          id classifications { ${CLASSIFICATION} }
        }
      }`,
      { id, ...args },
      as
    ),
    d => {
      const all = d.updateClassification.classifications ?? [];
      const i = all.findIndex(c => c.id === id);
      return toEntry(all[i], i);
    }
  );

export const updateClassificationEntrySelection = (
  classificationEntryID: string,
  selectedValueIDs: string[],
  as: GraphqlActor = TestUser.SPACE_ADMIN
) => updateEntry(classificationEntryID, { selected: selectedValueIDs }, as);

/** Legacy `display` is the entry's `visible` setting. */
export const updateClassificationEntryDisplay = (
  classificationEntryID: string,
  display: boolean,
  as: GraphqlActor = TestUser.SPACE_ADMIN
) => updateEntry(classificationEntryID, { settings: { visible: display } }, as);

/** Label and cardinality. PHOENIX GAP: an entry's values cannot be edited (only the template's). */
export const updateClassificationEntry = (
  classificationEntryID: string,
  update: { displayLabel?: string; cardinality?: Cardinality },
  as: GraphqlActor = TestUser.SPACE_ADMIN
) =>
  updateEntry(
    classificationEntryID,
    {
      label: update.displayLabel,
      settings: update.cardinality ? { selection: selection(update.cardinality) } : undefined,
    },
    as
  );

export const deleteClassificationEntry = async (ID: string, as: GraphqlActor = TestUser.SPACE_ADMIN) =>
  mapResult(
    await execute<{ removeClassification: { id: string } }, { id: string }>(
      'mutation ClassificationEntryDelete($id: UUID!) { removeClassification(id: $id) { id } }',
      { id: ID },
      as
    ),
    d => ({ id: ID, owner: d.removeClassification.id })
  );
