/**
 * Space (subspace) templates on Phoenix.
 *
 * PHOENIX GAP (whole file): a SPACE template cannot be made through the API.
 * - There is no save-as-template capture (legacy `createTemplateFromSpace`): no such mutation in
 *   phoenix/internal/adapter/graphql/schema (templates.graphql serves createTemplate, applyTemplate, updateTemplate and
 *   the classification writes only).
 * - `createTemplate(scope: <space>, kind: SPACE, about: { displayName })` answers UNAVAILABLE; core log:
 *   "createTemplate transaction: this template kind needs a structural body: unavailable"
 *   (internal/app/template_write.go validateTemplateInit).
 * - There is no deleteTemplate (`Cannot query field "deleteTemplate" on type "Mutation"`).
 * So no case below has a template to create, update, delete, apply or read the content space of. The apply path
 * (`applyTemplate(target, template, mode)`, FC TFC6 / FC-D12) is reachable only with a SPACE template.
 * Titles kept so the rule list survives.
 */
describe('Subspace templates - CRUD', () => {
  // PHOENIX GAP: no space capture; createTemplate(SPACE) UNAVAILABLE.
  test.skip('Create subspace template', async () => {});
  // PHOENIX GAP: no SPACE template to delete, and no deleteTemplate mutation.
  test.skip('Delete subspace template', async () => {});
  // PHOENIX GAP: no SPACE template to update.
  test.skip('Update subspace template', async () => {});
});

describe('innovation flow state sidebar round-trip', () => {
  // PHOENIX GAP: no save-as-template capture, so no template carries a stage sidebar to apply.
  test.skip('save-as-template then apply onto a subspace carries every state sidebar verbatim, content and order, including empty', async () => {});
  // PHOENIX GAP: applyTemplate needs a SPACE template, which cannot be created (FC TFC6 would be asserted here).
  test.skip('apply-from-template onto an existing L0 Space replaces its flow wholesale: template states, order and sidebars arrive verbatim over the target values', async () => {});
});
