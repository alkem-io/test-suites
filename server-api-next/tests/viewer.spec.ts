import { describe, expect, inject, test } from 'vitest';
import { getViewer } from '../src/operations';

const ANONYMOUS_VIEWER_ID = '00000000-0000-0000-0000-000000000000';

describe('viewer', () => {
  test('a signed-in request resolves to the signed-in user', async () => {
    const viewer = await getViewer('spaceAdmin');

    expect(viewer.session.authenticated).toBe(true);
    expect(viewer.session.authMethods).toContain('password');
    expect(viewer.id).not.toBe(ANONYMOUS_VIEWER_ID);
    expect(viewer.actor?.id).toBe(viewer.id);
    expect(viewer.actor?.actorType).toBe('user');
    expect(viewer.actor?.about?.displayName).toBeTruthy();
  });

  test('two accounts resolve to two different users', async () => {
    const [admin, member] = await Promise.all([getViewer('spaceAdmin'), getViewer('spaceMember')]);

    expect(member.session.authenticated).toBe(true);
    expect(member.id).not.toBe(admin.id);
    expect(inject('emails').spaceAdmin).not.toBe(inject('emails').spaceMember);
  });

  // Oracle for the tests above: without the cookie the same query answers the anonymous viewer.
  test('a request without a session is anonymous', async () => {
    const viewer = await getViewer('anonymous');

    expect(viewer.session.authenticated).toBe(false);
    expect(viewer.id).toBe(ANONYMOUS_VIEWER_ID);
    expect(viewer.actor).toBeNull();
  });
});
