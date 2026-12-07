import { readPlatformConfig, TestUser, type GraphqlActor } from '@alkemio/tests-lib';

/** The platform configuration (Phoenix `config`), as an anonymous visitor by default. */
export const fullConfiguration = (actor: GraphqlActor = 'anonymous') => readPlatformConfig(actor);

/** The banner slot's visual constraints (Phoenix `config.visualConstraints`, name `banner`). */
export const bannerVisualConstraints = async (actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const res = await readPlatformConfig(actor);
  return {
    error: res.error,
    constraints: res.data?.config.visualConstraints.find(c => c.name === 'banner'),
  };
};
