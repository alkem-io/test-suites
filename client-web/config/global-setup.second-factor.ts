/**
 * globalSetup for the second-factor runner.
 *
 * Nothing is set up once for the run. Each spec file registers the throwaway users, role users and organisations it
 * uses and removes them itself. The login proxy's per-address counter (server-go: more than 20 sign-in submissions
 * in 120 s) is not reachable from the runner and needs no clearing: a successful password sign-in clears the
 * runner's address, and every walk signs in more often than it sends a wrong code. The legacy
 * `clearAddressCounters` has no counterpart on server-go.
 */
export default async function globalSetup() {}
