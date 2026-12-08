/**
 * globalSetup for the second-factor runner.
 *
 * PHOENIX GAP: every second-factor walk is skipped (Phoenix enables no second factor), and the legacy login-proxy
 * address counters (`clearAddressCounters`) do not exist on the Phoenix stack, so there is nothing to set up.
 */
export default async function globalSetup() {}
