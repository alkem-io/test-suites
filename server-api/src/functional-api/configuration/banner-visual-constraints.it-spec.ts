// spec: client-web/src/functional-e2e/space-banner/space-banner-test-plan.md
// story: client-web#10178 (client-web#10222, server#6439)
//
// TC-03 — the cross-repo contract: `defaultVisualTypeConstraints(BANNER)` is
// what the client's crop dialog clamps against (`minAspectRatio`/
// `maxAspectRatio` bound the shape slider; `bannerCropAspectRatio` clamps the
// 10:1 default into them).
//
// Deliberately a NEW file, not a test added to `configuration.it-spec.ts` —
// that file carries a `test.only`, so a sibling test inside it would never
// run while looking green.

import { bannerVisualConstraints } from './configuration.request.params';

describe('Platform configuration — BANNER visual constraints (10178)', () => {
  test('TC-03 — the banner slot is 1200–3840 × 120–640, ratio 6–10, default 10', async () => {
    const { error, constraints } = await bannerVisualConstraints();
    expect(error).toBeUndefined();

    // Phoenix's seed (visual_constraints, slot `banner`): the default ratio is the 10:1 the client's crop dialog
    // starts from (legacy carried 6 and the client clamped its 10:1 default into [6, 10]; the result is the same).
    expect(constraints).toMatchObject({
      minWidth: 1200,
      minHeight: 120,
      maxWidth: 3840,
      maxHeight: 640,
      aspectRatio: 10,
      minAspectRatio: 6,
      maxAspectRatio: 10,
    });
    expect(constraints?.allowedTypes).toEqual(expect.arrayContaining(['image/png', 'image/jpeg']));

    // minHeight == ceil(minWidth / maxAspectRatio): would break if minWidth were lowered without minHeight.
    expect(constraints?.minHeight).toBe(
      Math.ceil((constraints?.minWidth ?? 0) / (constraints?.maxAspectRatio ?? 1))
    );
  });
});
