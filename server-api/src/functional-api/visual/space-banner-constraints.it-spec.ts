// spec: client-web/src/functional-e2e/space-banner/space-banner-test-plan.md
// story: client-web#10178 (client-web#10222, server#6439)
//
// TC-01/TC-02 — the lowered 1200×120 banner floor: published for the space's banner slot (TC-01) and enforced at the
// upload boundary, not just advertised (TC-02, BVA at 1199/1200 width).
//
// Phoenix: a space's banner is the `banner` image slot of the space (About.facets profile/banner), its bounds the one
// platform table `config.visualConstraints` (no per-space visual row), and an upload outside them is refused by the
// file container (PUT 400 invalid_upload).

import { TestUser } from '@alkemio/tests-lib';
import { TestScenarioFactory, OrganizationWithSpaceModel, TestScenarioConfig } from '@alkemio/tests-lib/legacy/scenario';
import { getVisualTypeConstraints, png, readImage, uploadImage } from './visual.request.params';

let baseScenario: OrganizationWithSpaceModel;

const scenarioConfig: TestScenarioConfig = {
  name: 'space-banner-constraints',
  space: {},
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Space BANNER visual constraints (10178)', () => {
  // TC-01 — the space's banner slot reports the lowered floor
  test('TC-01 — BANNER visual reports minWidth 1200 / minHeight 120', async () => {
    // The space has a banner slot (empty until an image is attached)…
    expect(await readImage(baseScenario.space.id, 'banner', TestUser.GLOBAL_ADMIN)).toBeNull();

    // …bounded by the platform's banner constraints.
    const { error, constraints: banner } = await getVisualTypeConstraints('banner');
    expect(error).toBeUndefined();
    expect(banner?.minWidth).toBe(1200);
    expect(banner?.minHeight).toBe(120);
    expect(banner?.maxWidth).toBe(3840);
    expect(banner?.maxHeight).toBe(640);
    expect(banner?.aspectRatio).toBe(10);
  });

  // TC-02 — the 1200px boundary is enforced, not just published (BVA)
  test('TC-02 — 1200×120 upload accepted; 1199×120 rejected', async () => {
    const spaceId = baseScenario.space.id;

    // Step 1: on the boundary — accepted, and the stored ratio is derived from the pixels (1200/120 = 10).
    const accepted = await uploadImage(spaceId, 'banner', png(1200, 120));
    expect(accepted.error).toBeUndefined();
    const stored = await readImage(spaceId, 'banner');
    expect(stored?.file_id).toEqual(accepted.id);
    expect(Number(stored?.aspect_ratio)).toBeCloseTo(10, 1);

    // Step 2: one pixel below the floor — refused by the file container, the slot keeps the 1200×120 image.
    const rejected = await uploadImage(spaceId, 'banner', png(1199, 120));
    expect(rejected.id).toBeUndefined();
    expect(rejected.error).toMatch(/failed: 400 .*invalid_upload/);
    expect((await readImage(spaceId, 'banner'))?.file_id).toEqual(accepted.id);
  });
});
