import * as dotenv from 'dotenv';

dotenv.config();

const env = (name: string, fallback: string): string => {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
};

const trimSlash = (url: string): string => url.replace(/\/+$/, '');

/**
 * Where the Phoenix stack under test lives and how the harness reaches it.
 *
 * Defaults are the self-contained local stack (`phoenix/deploy/local`, Compose project `phoenix-local`):
 * gateway on :3400, Swarmail on :8405, PostgreSQL on :55434, Kratos admin on :54435. For the dev stack
 * (`make dev-up`) set ALKEMIO_BASE_URL=http://localhost:3000 and MAIL_API_URL=http://localhost:8025.
 *
 * Every value is read once, at import.
 */
export type PhoenixTestConfig = {
  /** The gateway origin: client, GraphQL, login, files. */
  baseUrl: string;
  /** The one GraphQL endpoint Phoenix serves (`/graphql` is an alias). */
  graphqlUrl: string;
  /** Kratos public API behind the gateway. */
  kratosPublicUrl: string;
  /** Kratos admin API (direct, never behind the gateway). Empty when unreachable. */
  kratosAdminUrl: string;
  /** Swarmail HTTP API. */
  mailApiUrl: string;
  mailInbox: string;
  /** Password of every harness persona and of `admin@alkem.io` (Phoenix `DEV_ACCOUNT_PASSWORD`). */
  password: string;
  /** Domain of the harness persona addresses (`<persona>@<domain>`). */
  personaEmailDomain: string;
  adminEmail: string;
  /** Direct PostgreSQL of the stack: setup Phoenix serves no mutation for (plan assignment). Loopback only. */
  postgres: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  };
};

const baseUrl = trimSlash(env('ALKEMIO_BASE_URL', 'http://localhost:3400'));

export const testConfig: PhoenixTestConfig = {
  baseUrl,
  graphqlUrl: env('ALKEMIO_GRAPHQL_URL', `${baseUrl}/api/private/graphql`),
  kratosPublicUrl: trimSlash(
    env('KRATOS_PUBLIC_URL', `${baseUrl}/ory/kratos/public`),
  ),
  kratosAdminUrl: trimSlash(env('KRATOS_ADMIN_URL', 'http://127.0.0.1:54435')),
  mailApiUrl: trimSlash(env('MAIL_API_URL', 'http://localhost:8405')),
  mailInbox: env('MAIL_INBOX', 'default'),
  password: env('AUTH_TEST_HARNESS_PASSWORD', 'dev-only-Alkemio-account'),
  personaEmailDomain: env('PERSONA_EMAIL_DOMAIN', 'alkem.io'),
  adminEmail: env('AUTH_ADMIN_EMAIL', 'admin@alkem.io'),
  postgres: {
    host: env('POSTGRES_HOST', '127.0.0.1'),
    port: Number(env('POSTGRES_PORT', '55434')),
    database: env('POSTGRES_DATABASE', 'alkemio'),
    user: env('POSTGRES_USER', 'alkemio'),
    password: env('POSTGRES_PASSWORD', ''),
  },
};
