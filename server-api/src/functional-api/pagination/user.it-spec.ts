import { PhoenixErrorCode, registerTestUser, UniqueIDGenerator, type TestUserAccount } from '@alkemio/tests-lib';
import { paginatedUser, userAlone } from './pagination.request.params';

/**
 * Paging the user list on Phoenix (pagination.md PAG-01..PAG-10, PAG-19): the `actors` directory narrowed to users,
 * a forward-only Relay connection (`first`/`after`). The legacy cases counted the seeded users of a clean database;
 * Phoenix's stack is shared and long-lived, so the filter and cursor cases run over five run-unique users this file
 * registers (first name `pg<token>`, created in order, so the directory's creation order is known).
 */
const token = `pg${UniqueIDGenerator.getID().replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
const LAST_NAMES = ['alpha', 'bravo', 'charlie', 'delta', `zeta${token}`];
let fixture: TestUserAccount[] = [];
const emails = () => fixture.map(u => u.email);

beforeAll(async () => {
  fixture = [];
  for (const last of LAST_NAMES) {
    fixture.push(await registerTestUser({ prefix: token, name: { first: token, last } }));
  }
}, 300_000);

describe('Pagination - user', () => {
  // PAG-19: an item on a page is the same object as the one read on its own.
  test('query filtered user and verify data', async () => {
    // Act
    const requestPagination = await paginatedUser({
      first: 2,
      filter: { email: 'admin@alkem.io' },
    });
    const pageUser = requestPagination.data?.actors.edges.find(e => e.node.email === 'admin@alkem.io')?.node;
    const requestUser = await userAlone(pageUser?.id ?? '');

    // Assert
    expect(requestPagination.error).toBeUndefined();
    expect(pageUser).toBeDefined();
    const { firstName: _f, lastName: _l, ...alone } = requestUser.data!.node!;
    expect(pageUser).toEqual(expect.objectContaining(alone));
  });

  // FIXED PHOENIX DEFECT: PAG-19 in part — the same admin reading the same user gets `firstName`/`lastName` null on the
  // `actors` page (filter {types:[user], email:"admin@alkem.io"}) but "admin"/"alkemio" from `node(id)`; every other
  // selected field (id, email, handle, about.displayName) agrees. Reproduced 2026-12-03 on the local stack.
  // Filed as alkem-io/server-go#211. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('a page item carries the same first and last name as the user read on its own', async () => {
    const page = await paginatedUser({ first: 2, filter: { email: 'admin@alkem.io' } });
    const pageUser = page.data?.actors.edges.find(e => e.node.email === 'admin@alkem.io')?.node;
    const alone = await userAlone(pageUser!.id);
    expect(pageUser).toEqual(alone.data?.node);
  });

  describe('Pagination with filter', () => {
    // PAG-09: a filter keeps every item containing the text in one of its fields, ignoring capitals; an empty
    // text keeps everything. `terms` = display/first/last name (the directory), `email` = the admin listing.
    // `$result1`/`$result2` are fixture indexes (-1: not a fixture user).
    test.each`
      first | filter                                  | result1 | result2 | usersCount
      ${1}  | ${() => ({ terms: token })}             | ${0}    | ${0}    | ${1}
      ${2}  | ${() => ({ email: token })}             | ${0}    | ${1}    | ${2}
      ${11} | ${() => ({ terms: token.toUpperCase() })} | ${0}  | ${4}    | ${5}
      ${17} | ${() => ({ terms: `zeta${token}` })}     | ${4}    | ${4}    | ${1}
      ${13} | ${() => ({ email: fixture[2].email })}  | ${2}    | ${2}    | ${1}
      ${2}  | ${() => ({ terms: '' })}                | ${-1}   | ${-1}   | ${2}
    `(
      'Quering: "$first" with filter: "$filter", returns users: "$result1","$result2", and userCount: "$usersCount" ',
      async ({ first, filter, result1, result2, usersCount }) => {
        // Act
        const request = await paginatedUser({ first, filter: filter() });
        const users = request.data?.actors.edges.map(e => e.node.email) ?? [];

        // Assert
        expect(request.error).toBeUndefined();
        expect(users).toHaveLength(usersCount);
        if (result1 >= 0) expect(users).toContain(emails()[result1]);
        if (result2 >= 0) expect(users).toContain(emails()[result2]);
        // A full fixture page is exactly the fixture, in creation order.
        if (usersCount === LAST_NAMES.length) expect(users).toEqual(emails());
      }
    );
  });

  describe('Pagination without filter', () => {
    // PAG-01: a page of the asked size, and whether more items follow (the shared stack has more than 11 users).
    test.each`
      first | usersCount
      ${11} | ${11}
      ${7}  | ${7}
      ${2}  | ${2}
    `(
      'Quering: first: "$first" and last: "undefined", returns users: "$usersCount" users ',
      async ({ first, usersCount }) => {
        // Act
        const request = await paginatedUser({ first });
        const page = request.data?.actors;

        // Assert
        expect(request.error).toBeUndefined();
        expect(page?.edges).toHaveLength(usersCount);
        expect(page?.pageInfo.hasNextPage).toBe(true);
        expect(page?.pageInfo.hasPreviousPage).toBe(false);
      }
    );

    // PHOENIX GAP: Phoenix's connections page forward only — `actors` declares `first`/`after`, no `last`/`before`
    // (phoenix/internal/adapter/graphql/schema/actors.graphql), so "the last N" cannot be asked for: a document with
    // `last: 17` is refused by GraphQL validation (HTTP 422, VALIDATION "invalid"). PAG-06 (legacy defect F1) is moot.
    // Re-checked 2026-12-14 on develop 3f4861a: still open — `actors(filter, first, after)` has no `last`/`before`,
    // and `{ actors(last: 17) { … } }` sent to the running server is answered VALIDATION "invalid".
    test.skip('Quering: first: "undefined" and last: "17", returns users: "space.admin@alkem.io","non.space@alkem.io", and userCount: "12" ', () => {});
  });

  // Legacy: skipped for bug #3571. Phoenix: the marker contract (PAG-05, PAG-08) over the five fixture users.
  describe('Pagination with cursors', () => {
    // Arrange
    let startCursor = '';
    let endCursor = '';
    const filter = () => ({ terms: token });
    const page = async (first: number, after: string) => {
      const request = await paginatedUser({ first, after, filter: filter() });
      expect(request.error).toBeUndefined();
      const data = request.data!.actors;
      return { emails: data.edges.map(e => e.node.email), pageInfo: data.pageInfo, edges: data.edges };
    };

    beforeAll(async () => {
      const request = await paginatedUser({ first: 2, filter: filter() });
      const returnedData = request.data?.actors.pageInfo;
      startCursor = returnedData?.startCursor ?? '';
      endCursor = returnedData?.endCursor ?? '';
      expect(request.data?.actors.edges.map(e => e.node.email)).toEqual(emails().slice(0, 2));
    });

    test('query users with parameter: first: "1", after = startCursor ', async () => {
      const { emails: got, pageInfo, edges } = await page(1, startCursor);
      expect(got).toEqual([emails()[1]]);
      expect(pageInfo).toEqual(
        expect.objectContaining({
          hasNextPage: true,
          hasPreviousPage: true,
          startCursor: edges[0].cursor,
          endCursor: edges[0].cursor,
        })
      );
    });

    test('query users with parameter: first: "2", after = startCursor ', async () => {
      const { emails: got, pageInfo } = await page(2, startCursor);
      expect(got).toEqual(emails().slice(1, 3));
      expect(pageInfo).toEqual(expect.objectContaining({ hasNextPage: true, hasPreviousPage: true }));
    });

    test('query users with parameter: first: "1", after = endCursor ', async () => {
      const { emails: got, pageInfo, edges } = await page(1, endCursor);
      expect(got).toEqual([emails()[2]]);
      expect(pageInfo).toEqual(
        expect.objectContaining({
          hasNextPage: true,
          hasPreviousPage: true,
          startCursor: edges[0].cursor,
          endCursor: edges[0].cursor,
        })
      );
    });

    test('query users with parameter: first: "2", after = endCursor ', async () => {
      const { emails: got, pageInfo } = await page(2, endCursor);
      expect(got).toEqual(emails().slice(2, 4));
      expect(pageInfo).toEqual(expect.objectContaining({ hasNextPage: true, hasPreviousPage: true }));
    });

    test('query users with parameter: first: "4", after = endCursor ', async () => {
      // Only three fixture users follow the marker: the page is short and says nothing more follows.
      const { emails: got, pageInfo } = await page(4, endCursor);
      expect(got).toEqual(emails().slice(2));
      expect(pageInfo).toEqual(expect.objectContaining({ hasNextPage: false, hasPreviousPage: true }));
    });

    test('query users with parameter: first: "12", after = endCursor ', async () => {
      const { emails: got, pageInfo, edges } = await page(12, endCursor);
      expect(got).toEqual(emails().slice(2));
      expect(pageInfo).toEqual(
        expect.objectContaining({
          hasNextPage: false,
          hasPreviousPage: true,
          startCursor: edges[0].cursor,
          endCursor: edges[edges.length - 1].cursor,
        })
      );
    });
  });

  describe('Invalid pagination queries', () => {
    // PAG-02: mixing directions, or a backward marker, is refused before any data is read. Phoenix declares no
    // `last`/`before`, so every such document fails GraphQL validation: code VALIDATION, generic message.
    // PAG-05: a marker that is not an item of the list is refused (VALIDATION) — the last row.
    test.each`
      first        | last         | before                                    | after
      ${1}         | ${1}         | ${undefined}                              | ${undefined}
      ${1}         | ${undefined} | ${'71010bea-e4bd-464d-ab05-30dc4bb00dcb'} | ${undefined}
      ${1}         | ${1}         | ${undefined}                              | ${'71010bea-e4bd-464d-ab05-30dc4bb00dcb'}
      ${undefined} | ${1}         | ${undefined}                              | ${'71010bea-e4bd-464d-ab05-30dc4bb00dcb'}
      ${1}         | ${undefined} | ${undefined}                              | ${'71010bea-e4bd-464d-ab05-30dc4bb00dcb'}
      ${0}         | ${undefined} | ${undefined}                              | ${undefined}
    `(
      'Quering: first: "$first", last: "$last", before: "$before", after: "$after" returns error: "VALIDATION" ',
      async ({ first, last, before, after }) => {
        // Act
        const request = await paginatedUser({ first, last, before, after });

        // Assert
        expect(request.data).toBeUndefined();
        expect(request.error?.errors[0].code).toBe(PhoenixErrorCode.VALIDATION);
      }
    );
  });

  // PAG-10 (W1): every signed-in user may page the user list; a visitor is refused.
  test('a visitor cannot page the user list; a registered user can', async () => {
    const anonymous = await paginatedUser({ first: 2 }, 'anonymous');
    expect(anonymous.error?.errors[0].code).toBe(PhoenixErrorCode.FORBIDDEN);

    const registered = await paginatedUser({ first: 2 }, { session: fixture[0].session });
    expect(registered.error).toBeUndefined();
    expect(registered.data?.actors.edges).toHaveLength(2);
  });
});
