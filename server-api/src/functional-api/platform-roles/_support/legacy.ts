 
/**
 * The legacy-server harness names the platform-roles suite was written against and the Phoenix lib does not have
 * (the codegen'd `Sdk`, bearer tokens, legacy enums, Swarmail-less MailSlurper items, …).
 *
 * They stand here as untyped placeholders so the legacy fixture groups (`groups/a*.ts`) and the not-yet-ported rule
 * specs still COMPILE and keep their case titles. Nothing that runs on Phoenix reaches them: the role files run the
 * Phoenix invocations in `phoenix-invocations.ts` and skip every capability that has none; the legacy-only spec files
 * are `describe.skip` with a marker. Calling a placeholder function throws, so an accidental use fails loudly.
 */

const legacyOnly = (name: string) => (): never => {
  throw new Error(`platform-roles: \`${name}\` is a legacy-server helper with no Phoenix equivalent`);
};

/** An enum stand-in: any member reads as its own key (never sent to Phoenix). */
const legacyEnum = (): any => new Proxy({}, { get: (_target, key) => String(key) });

export type Sdk = any;
export type MailItem = any;

export const getGraphqlClient: any = legacyOnly('getGraphqlClient');
export const seedPlatformRoleUsers: any = legacyOnly('seedPlatformRoleUsers');
export const getUserToken: any = legacyOnly('getUserToken');
export const provisionTestIdentities: any = legacyOnly('provisionTestIdentities');
export const harnessPostgresConfigured: any = () => false;
export const testConfiguration: any = {
  endPoints: { server: '', rest: '', graphql: { private: '', public: '' }, mcp: '' },
};

export const RoleName: any = legacyEnum();
export type RoleName = string;
export const CredentialType: any = legacyEnum();
export type CredentialType = string;
export const AuthorizationCredential: any = legacyEnum();
export type AuthorizationCredential = string;
export const AuthorizationPrivilege: any = legacyEnum();
export const VirtualContributorWellKnown: any = legacyEnum();
export const LicensingCredentialBasedCredentialType: any = legacyEnum();
export const LicensingCredentialBasedPlanType: any = legacyEnum();
export const SpaceVisibility: any = legacyEnum();
export type SpaceVisibility = string;
export const ForumDiscussionCategory: any = legacyEnum();
export const McpApiKeyOperation: any = legacyEnum();
export const McpApiKeyStatus: any = legacyEnum();
export type McpApiKeyStatus = string;
export const TemplateType: any = legacyEnum();
export type TemplateType = string;

/** The legacy break-glass Platform Roles Admin (Phoenix seeds `admin@alkem.io` with roles-admin too). */
export const BOOTSTRAP_ROLES_ADMIN_EMAIL = 'admin@alkem.io';
/** Roles that may only be granted to an account marked as a service profile. */
export const NEEDS_SERVICE_PROFILE: ReadonlySet<string> = new Set(['PLATFORM_SPACES_READER']);
/** Legacy fixed single-role user names; Phoenix's run seeds run-unique users instead (see global-setup.ts). */
export const PLATFORM_ROLE_USERS: any = new Proxy({}, { get: (_target, key) => `platformroles.${String(key).toLowerCase()}` });
export const platformRoleEmail = (role: string): string => `platformroles.${role.toLowerCase().replace(/_/g, '')}@alkem.io`;
export const PLATFORM_ROLE_NAMES: any = legacyOnly('PLATFORM_ROLE_NAMES');
