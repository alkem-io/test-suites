import { errorCode as codeOf } from '@alkemio/tests-lib';
import { TestScenarioFactory, OrganizationWithSpaceModel, TestScenarioConfig } from '@alkemio/tests-lib/legacy/scenario';
import { attachImage, getVisualTypeConstraints, png, readImage, uploadImage } from './visual.request.params';

/**
 * R71 adjustable banner (server#6346, client-web#10121) on Phoenix.
 *
 * Legacy kept two sources of truth — the compiled constants and a stored per-visual row the upload validator read —
 * so a deployment could ship the code without the data migration. Phoenix has ONE: the platform table
 * `config.visualConstraints` (slot names `avatar`, `banner`, `banner_wide`, `card`), checked both at upload and when an
 * image is attached; there is no per-space row to migrate. A banner's chosen shape is the attached image's
 * `aspectRatio` (`attachFile(owner, file, 'banner', aspectRatio)`), stored as About.facets profile/banner.aspect_ratio.
 */

const BANNER_MIN_RATIO = 6;
const BANNER_MAX_RATIO = 10;
/** The banner bounds after server#6346 + server#6439 (floor 1200x120, minHeight = ceil(minWidth / maxRatio)). */
const BANNER_ROW_BOUNDS = {
  minWidth: 1200,
  maxWidth: 3840,
  minHeight: 120,
  maxHeight: 640,
};

let baseScenario: OrganizationWithSpaceModel;
let spaceId = '';
let bannerFileId = '';

const scenarioConfig: TestScenarioConfig = {
  name: 'banner-aspect-ratio',
  space: {},
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);
  spaceId = baseScenario.space.id;
  // A banner image the ratio writes re-attach (1600x200 = 8:1, inside the 6..10 range).
  const up = await uploadImage(spaceId, 'banner', png(1600, 200));
  expect(up.error).toBeUndefined();
  bannerFileId = up.id!;
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

const setRatio = (ratio: number) => attachImage(spaceId, 'banner', bannerFileId, undefined, { aspectRatio: ratio });

describe('R71 banner aspect ratio — the CONSTANTS contract', () => {
  test('BANNER is the adjustable type: the ratio range is 6..10', async () => {
    const { error, constraints: c } = await getVisualTypeConstraints('banner');
    expect(error).toBeUndefined();
    expect(c!.minAspectRatio).toEqual(BANNER_MIN_RATIO);
    expect(c!.maxAspectRatio).toEqual(BANNER_MAX_RATIO);
    // The default shape is 10:1 (server#6452), the shape a bannerless page shows.
    expect(c!.aspectRatio).toEqual(BANNER_MAX_RATIO);
    // Height bounds span the whole ratio range:
    //   minHeight = ceil(minWidth / maxAspectRatio), maxHeight = maxWidth / minAspectRatio
    expect(c!.minHeight).toEqual(Math.ceil(c!.minWidth / c!.maxAspectRatio));
    expect(c!.maxHeight).toEqual(c!.maxWidth / c!.minAspectRatio);
  });

  test.each([
    ['AVATAR', 1],
    ['BANNER_WIDE', 10],
    ['CARD', 1.6],
  ])('%s keeps a FIXED shape (min == max == %s)', async (type, ratio) => {
    const { error, constraints: c } = await getVisualTypeConstraints(String(type).toLowerCase());
    expect(error).toBeUndefined();
    expect(c, `config.visualConstraints has no ${String(type).toLowerCase()} slot`).toBeDefined();
    expect(c!.minAspectRatio).toEqual(ratio);
    expect(c!.maxAspectRatio).toEqual(ratio);
    expect(c!.aspectRatio).toEqual(ratio);
  });
});

describe('R71 banner aspect ratio — the STORED ROW (migration gate)', () => {
  // Phoenix: there is no stored per-space row; the bounds the upload validator enforces ARE the platform table, so the
  // migration gate reduces to the table carrying the widened bounds (and the upload boundary in
  // space-banner-constraints.it-spec.ts proving they are enforced).
  test('the space BANNER row carries the WIDENED bounds', async () => {
    const { error, constraints: v } = await getVisualTypeConstraints('banner');
    expect(error).toBeUndefined();
    expect({ minWidth: v!.minWidth, maxWidth: v!.maxWidth, minHeight: v!.minHeight, maxHeight: v!.maxHeight }).toEqual(
      BANNER_ROW_BOUNDS
    );
  });
});

describe('R71 banner aspect ratio — updateVisual boundaries', () => {
  test.each([
    ['the lower bound', BANNER_MIN_RATIO],
    ['an interior value', 8],
    ['the upper bound', BANNER_MAX_RATIO],
  ])('accepts %s (%s) and persists it', async (_label, ratio) => {
    const res = await setRatio(ratio as number);
    expect(res.error, JSON.stringify(res.error)).toBeUndefined();

    // Round-trip: re-read rather than trusting the mutation's answer.
    expect((await readImage(spaceId, 'banner'))?.aspect_ratio).toEqual(ratio);
  });

  test.each([
    ['just below the lower bound', 5.9],
    ['just above the upper bound', 10.1],
    ['far below', 1],
  ])('rejects %s (%s)', async (_label, ratio) => {
    const res = await setRatio(ratio as number);
    // Phoenix answers the generic VALIDATION code (no range text in the message).
    expect(codeOf(res), 'expected a validation error').toBe('VALIDATION');
  });

  test('a rejected write leaves the stored ratio untouched', async () => {
    await setRatio(BANNER_MAX_RATIO);
    await setRatio(99);

    expect((await readImage(spaceId, 'banner'))?.aspect_ratio).toEqual(BANNER_MAX_RATIO);
  });
});
