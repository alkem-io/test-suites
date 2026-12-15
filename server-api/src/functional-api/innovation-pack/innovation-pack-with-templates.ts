import { LogManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { createInnovationPack } from './innovation_pack.request.params';
import { createWhiteboardTemplate } from '@functional-api/templates/whiteboard/whiteboard-templates.request.params';

/**
 * Seeding script (not a spec): an innovation pack with a whiteboard template.
 * NOT PORTED (re-checked 2026-12-14 on server-go develop 3f4861a): it still calls the legacy-named placeholder in
 * innovation_pack.request.params.ts, which answers UNAVAILABLE without calling the server. Packs and organizations
 * CAN be created on server-go (lib `createInnovationPack(account, displayName, actor)`, `createOrganization`); the
 * script has to be rewritten onto those before it seeds anything.
 */
const uniqueId = UniqueIDGenerator.getID();
const packName = process.env.PACK_NAME || `Default Innovation Pack Name ${uniqueId}`;
const packNameId = `pack-nameid-${uniqueId}`;

const main = async () => {
  const providerId = process.env.ORG_ID || '';
  const packData = await createInnovationPack(packName, packNameId, providerId);
  if (packData.error) throw new Error(JSON.stringify(packData.error));
  const templateSetId = (packData.data as any)?.createInnovationPack.templatesSet?.id ?? '';
  await createWhiteboardTemplate(templateSetId);
};

main().catch(error => {
  LogManager.getLogger().error(error);
});
