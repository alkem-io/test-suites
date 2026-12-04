import { TestUserManager, closeHarnessDb, testConfig } from '@alkemio/tests-lib';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

/**
 * Remove cached per-persona sessions from previous runs. The authenticated
 * session fixture reuses `.auth/persona.*.json` across worker restarts within a
 * run; clearing them here keeps that reuse strictly run-scoped, so a stale /
 * expired session can never leak into a fresh run.
 *
 * Resolve `.auth` from `process.cwd()` — NOT `__dirname` — so this matches the
 * location the fixture writes to (`authenticated-session.fixture.ts` also uses
 * `process.cwd()/.auth`).
 */
export function clearPersonaSessions() {
  const authDir = path.join(process.cwd(), process.env.PW_AUTH_DIR || '.auth');
  if (!fs.existsSync(authDir)) return;
  for (const file of fs.readdirSync(authDir)) {
    if (file.startsWith('persona.') && file.endsWith('.json')) {
      fs.rmSync(path.join(authDir, file), { force: true });
    }
  }
}

/**
 * Provisions every harness persona on the Phoenix stack before any worker starts: registered and verified through
 * Kratos when missing, signed in, platform roles set, the harness plan granted to the personas that create spaces
 * (see @alkemio/tests-lib TestUserManager). A spec's persona login (`createPersonaTest`) then only signs in.
 */
export default async function globalSetup() {
  console.log(`[globalSetup] Phoenix stack ${testConfig.baseUrl} — provisioning personas…`);
  clearPersonaSessions();
  const personas = await TestUserManager.ensure();
  console.log(`[globalSetup] ${personas.length} personas ready`);
  await closeHarnessDb();
}
