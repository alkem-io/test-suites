import { listMails, type Mail } from '@alkemio/tests-lib';

/**
 * The legacy MailSlurper item shape the walks assert on, read from Swarmail (the Phoenix stack's mail sink).
 * `body` is the HTML part (the text part when there is none); `links` are the links Swarmail extracted.
 */
export type MailItem = {
  id: string;
  subject: string;
  body: string;
  toAddresses: string[];
  links: string[];
  receivedMs: number;
};

const toItem = (m: Mail): MailItem => ({
  id: m.id,
  subject: m.subject,
  body: m.html ?? m.text ?? '',
  toAddresses: [...new Set([...m.to, ...m.recipients])],
  links: m.links,
  receivedMs: m.receivedMs,
});

/** Every mail addressed exactly to `address` (newest first, at most 250), never pruning the inbox. */
export const mailsTo = async (address: string, since?: number): Promise<MailItem[]> =>
  (await listMails({ to: address, since }, 250)).map(toItem);
