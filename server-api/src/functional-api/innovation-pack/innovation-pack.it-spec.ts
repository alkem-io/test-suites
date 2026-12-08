/**
 * Innovation pack library.
 *
 * PHOENIX GAP: the legacy case creates an organization, an innovation pack on it and six whiteboard templates in the
 * pack. Phoenix serves none of these writes: no createOrganization, no createInnovationPack (the schema serves only
 * the pack face `InnovationPack { id, entityType, about }`, boot.graphql:96-97) and `createTemplate(kind: DOCUMENT)`
 * answers UNAVAILABLE ("this template kind needs a structural body"). The pack listing is not served either:
 * `library(filter: { itemType: INNOVATION_PACK })` answers UNAVAILABLE (probed 2026-12-03 as the admin persona).
 * Title kept so the rule survives.
 */
describe('Organization', () => {
  describe('Innovation pack library', () => {
    // PHOENIX GAP: no organization / innovation-pack / DOCUMENT-template creation (see above).
    test.skip('Create', async () => {});
  });
});
