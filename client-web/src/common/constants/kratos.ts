import { config } from 'dotenv';

config({ path: '.env' });

export const kratosVerificationFlowEndpoint = '/verification/api';
export const kratosDomain =
  process.env.KRATOS_ENDPOINT ??
  'http://localhost:3400/identity/ory/kratos/public';
