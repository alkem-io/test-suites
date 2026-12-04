import { LogManager, UniqueIDGenerator } from '@alkemio/tests-lib';
import { createInnovationPack } from './innovation_pack.request.params';
import { createWhiteboardTemplate } from '@functional-api/templates/whiteboard/whiteboard-templates.request.params';

/**
 * Seeding script (not a spec): an innovation pack with a whiteboard template.
 * PHOENIX GAP: packs cannot be created (no createInnovationPack) and organizations cannot be created either, so this
 * script reports the gap: `ORG_ID` must name an existing account/organization and the pack call answers UNAVAILABLE.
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
