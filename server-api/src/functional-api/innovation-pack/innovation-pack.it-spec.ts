/**
 * Innovation pack library: an organisation hosts a pack that carries templates (innovation-pack knowledge IPK-01,
 * IPK-04; legacy case "Organization > Innovation pack library > Create").
 *
 * The legacy case created an organisation, a pack on it and six WHITEBOARD templates in the pack. On Phoenix
 * (develop 78226a9) the organisation and the pack can be created (`createOrganization`, `createCatalogue`) and a
 * pack takes templates; the one kind the API lets a test create is GUIDELINES — `createTemplate(kind: DOCUMENT)`
 * still answers UNAVAILABLE ("this template kind needs a structural body"). So the case runs with guidelines
 * templates, and the whiteboard variant stays a labelled gap.
 */
import {
  createInnovationPack,
  createOrganization,
  readAdminNode,
  readCatalogueView,
  readHostedOnAccount,
  readTemplates,
  TestUser,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { createGuidelinesTemplate } from '../templates/phoenix-templates.helpers';

const uid = () => `packlib${UniqueIDGenerator.getID()}`.toLowerCase();

describe('Organization', () => {
  describe('Innovation pack library', () => {
    test('Create: an organisation hosts a pack, and the pack carries the templates added to it', async () => {
      const org = await createOrganization({ displayName: `Org ${uid()}` }, TestUser.GLOBAL_ADMIN);
      expect(org.error, JSON.stringify(org.error)).toBeUndefined();
      const orgId = org.data!.createOrganization.node.id;
      const account = ((await readHostedOnAccount(orgId, TestUser.GLOBAL_ADMIN)).data!.node as any).account.id as string;

      const created = await createInnovationPack(account, `Pack ${uid()}`, TestUser.GLOBAL_ADMIN);
      expect(created.error, JSON.stringify(created.error)).toBeUndefined();
      const pack = created.data!.createCatalogue.id;

      // IPK-04: the provider of a pack is the host of its account.
      expect(((await readAdminNode(pack, TestUser.GLOBAL_ADMIN)).data!.node as any).host.id).toBe(orgId);
      expect(((await readCatalogueView(pack, TestUser.GLOBAL_ADMIN)).data!.node as any).templateCount).toBe(0);

      const titles = Array.from({ length: 6 }, (_, i) => `Template ${i + 1} ${uid()}`);
      for (const title of titles) {
        const res = await createGuidelinesTemplate(pack, title, TestUser.GLOBAL_ADMIN);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      }

      expect(((await readCatalogueView(pack, TestUser.GLOBAL_ADMIN)).data!.node as any).templateCount).toBe(6);
      const listed = (await readTemplates(pack, TestUser.GLOBAL_ADMIN)).data!.templates.map(t => t.about.displayName).sort();
      expect(listed).toEqual([...titles].sort());
      // The organisation's account lists the pack among what it hosts.
      const hosted = ((await readHostedOnAccount(orgId, TestUser.GLOBAL_ADMIN)).data!.node as any).account.hosted.packs;
      expect(hosted.map((p: { id: string }) => p.id)).toEqual([pack]);
    });

    // PHOENIX GAP: createTemplate(kind: DOCUMENT) answers UNAVAILABLE, so the six WHITEBOARD templates of the legacy
    // case cannot be created (see templates/whiteboard/whiteboard-templates.it-spec.ts).
    test.skip('Create: the pack carries six whiteboard templates', () => {});
  });
});
