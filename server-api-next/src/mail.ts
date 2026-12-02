/**
 * Mail through Swarmail's own API (the catcher behind dev and test; description at `<mailUrl>/openapi.json`).
 * Uses the long-poll `await` endpoint, so there is no sleep-and-retry loop; the MailSlurper-compatible
 * `/mailslurper-api` path is deliberately not used.
 */
export type Mail = { id: string; subject: string; received_ms: string; text: string; links: string[]; codes: string[] };

/** Waits until a mail matching the filter has arrived and returns the newest match. */
export const awaitMail = async (
  mailUrl: string,
  filter: { to: string; subject?: string; sinceMs?: number },
  timeoutMs = 20_000
): Promise<Mail> => {
  const query = new URLSearchParams({ to: filter.to, count: '1', limit: '1', timeout_ms: String(timeoutMs) });
  if (filter.subject) query.set('subject', filter.subject);
  if (filter.sinceMs) query.set('since_ms', String(filter.sinceMs));
  const response = await fetch(`${mailUrl}/api/v1/inboxes/default/await?${query}`);
  const body = (await response.json().catch(() => undefined)) as { emails?: Mail[] } | undefined;
  const mail = body?.emails?.[0];
  if (!response.ok || !mail) {
    throw new Error(`no mail to ${filter.to}${filter.subject ? ` with subject "${filter.subject}"` : ''} within ${timeoutMs} ms (HTTP ${response.status})`);
  }
  return mail;
};
