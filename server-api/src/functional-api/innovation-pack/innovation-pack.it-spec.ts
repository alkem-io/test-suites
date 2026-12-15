/**
 * Innovation pack library: an organisation hosts a pack that carries templates (innovation-pack knowledge IPK-01,
 * IPK-04; legacy case "Organization > Innovation pack library > Create").
 *
 * The legacy case created an organisation, a pack on it and six WHITEBOARD templates in the pack. On Phoenix
 * (develop 78226a9) the organisation and the pack can be created (`createOrganization`, `createCatalogue`) and a
 * pack takes templates. The first case runs with GUIDELINES templates (the one kind the API let a test create on
 * 78226a9); the whiteboard variant of the legacy case runs since the re-check of 2026-12-14 on develop 3f4861a,
 * where `createTemplate(kind: DOCUMENT, init: { document })` is served.
 */
import {
  createInnovationPack,
  createOrganization,
  execute,
  readAdminNode,
  readCatalogueView,
  readHostedOnAccount,
  readTemplates,
  TemplateKind,
  TestUser,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { createGuidelinesTemplate } from '../templates/phoenix-templates.helpers';

const CREATE_WHITEBOARD_TEMPLATE = `mutation CreateWhiteboardTemplate($scope: UUID!, $about: UpdateAboutInput) {
  createTemplate(scope: $scope, kind: DOCUMENT, about: $about, init: { document: { docType: EXCALIDRAW } }) {
    node { id ... on Template { kind documents { id docType } } }
  }
}`;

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

    // Was a PHOENIX GAP (createTemplate(kind: DOCUMENT) answered UNAVAILABLE). Re-checked 2026-12-14 on develop
    // 3f4861a: a DOCUMENT template is made with `init: { document: { docType } }` (schema/templates.graphql
    // TemplateDocumentInitInput; internal/app/template_write.go validateTemplateInit).
    test('Create: the pack carries six whiteboard templates', async () => {
      const org = await createOrganization({ displayName: `Org ${uid()}` }, TestUser.GLOBAL_ADMIN);
      expect(org.error, JSON.stringify(org.error)).toBeUndefined();
      const orgId = org.data!.createOrganization.node.id;
      const account = ((await readHostedOnAccount(orgId, TestUser.GLOBAL_ADMIN)).data!.node as any).account.id as string;
      const created = await createInnovationPack(account, `Pack ${uid()}`, TestUser.GLOBAL_ADMIN);
      expect(created.error, JSON.stringify(created.error)).toBeUndefined();
      const pack = created.data!.createCatalogue.id;
      expect(((await readCatalogueView(pack, TestUser.GLOBAL_ADMIN)).data!.node as any).templateCount).toBe(0);

      const titles = Array.from({ length: 6 }, (_, i) => `Whiteboard ${i + 1} ${uid()}`);
      const ids: string[] = [];
      for (const title of titles) {
        const res = await execute<any, any>(CREATE_WHITEBOARD_TEMPLATE as any, { scope: pack, about: { displayName: title } }, TestUser.GLOBAL_ADMIN);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        const node = res.data.createTemplate.node;
        expect(node.kind).toBe('DOCUMENT');
        // Each template holds one whiteboard of its own.
        expect(node.documents.map((document: { docType: string }) => document.docType)).toEqual(['EXCALIDRAW']);
        ids.push(node.id);
      }

      expect(((await readCatalogueView(pack, TestUser.GLOBAL_ADMIN)).data!.node as any).templateCount).toBe(6);
      const listed = (await readTemplates(pack, TestUser.GLOBAL_ADMIN, TemplateKind.Document)).data!.templates;
      expect(listed.map(t => t.id).sort()).toEqual([...ids].sort());
      expect(listed.map(t => t.about.displayName).sort()).toEqual([...titles].sort());
    });
  });
});
