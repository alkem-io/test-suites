import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ACCOUNTS = ['spaceAdmin', 'spaceMember', 'orgAdmin', 'platformSupport'] as const;
export type Account = (typeof ACCOUNTS)[number];

export type Config = {
  baseUrl: string;
  mailUrl: string;
  fixtureSpaceUrl: string;
  fixtureOrgHandle: string;
  sessionCookie: string;
  password: string;
  emails: Record<Account, string>;
};

const DEFAULT_ENV_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');

/**
 * Settings come from process.env first, then from the git-ignored `server-api-next/.env`
 * (same pattern as server-api and client-web; ALKEMIO_NEXT_ENV_FILE points elsewhere).
 * `.env.default` lists the keys. The password is never committed.
 */
const readEnvFile = (): Record<string, string> => {
  const file = process.env.ALKEMIO_NEXT_ENV_FILE ?? DEFAULT_ENV_FILE;
  if (!fs.existsSync(file)) return {};
  const values: Record<string, string> = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
};

export const loadConfig = (): Config => {
  const file = readEnvFile();
  const get = (key: string, fallback?: string): string => {
    const value = process.env[key] ?? file[key] ?? fallback;
    if (!value) {
      throw new Error(`${key} is not set: export it, or add it to ${DEFAULT_ENV_FILE} (copy .env.default).`);
    }
    return value;
  };
  const baseUrl = get('ALKEMIO_NEXT_BASE_URL', 'https://dev-alkem.io').replace(/\/$/, '');
  return {
    baseUrl,
    mailUrl: get('ALKEMIO_NEXT_MAIL_URL', `${baseUrl}/mail`).replace(/\/$/, ''),
    fixtureSpaceUrl: get('ALKEMIO_NEXT_FIXTURE_SPACE_URL', '/r82-105425qafixture'),
    fixtureOrgHandle: get('ALKEMIO_NEXT_FIXTURE_ORG_HANDLE', 'org-orgadmin'),
    sessionCookie: get('ALKEMIO_NEXT_SESSION_COOKIE', 'phoenix_session'),
    password: get('ALKEMIO_DEV_TEST_PASSWORD'),
    emails: {
      spaceAdmin: get('ALKEMIO_NEXT_SPACE_ADMIN_EMAIL'),
      spaceMember: get('ALKEMIO_NEXT_SPACE_MEMBER_EMAIL'),
      orgAdmin: get('ALKEMIO_NEXT_ORG_ADMIN_EMAIL'),
      platformSupport: get('ALKEMIO_NEXT_PLATFORM_SUPPORT_EMAIL'),
    },
  };
};
