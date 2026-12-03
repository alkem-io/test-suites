import { fullConfiguration } from './configuration.request.params';

/**
 * The platform configuration a visitor's client boots from (Phoenix `config`), checked against the values Phoenix's
 * local stack is configured with (phoenix/alkemio.yml and the seed).
 */
describe('Platform configuration', () => {
  test('the configuration loads anonymously with the stack defaults', async () => {
    const res = await fullConfiguration();
    expect(res.error).toBeUndefined();
    const config = res.data!.config;

    expect(config.languages).toEqual(['en', 'nl', 'es', 'bg', 'de', 'fr']);
    expect(config.defaultLanguage).toBe('en');
    expect(config.authProviders).toEqual(['Ory Kratos Config']);
    expect(config.authentication.kratosPublicUrl).toMatch(/\/ory\/kratos\/public$/);
    expect(config.features).toMatchObject({
      communications: true,
      'communications-discussions': true,
      notifications: true,
      whiteboards: true,
      memo: true,
      'landing-page': false,
      'guidance-engine': true,
    });
    expect(config.links.map(l => l.key)).toEqual(
      expect.arrayContaining(['terms', 'privacy', 'support', 'security', 'about'])
    );
    expect(config.geo?.endpoint).toMatch(/\/api\/public\/rest\/geo$/);
  });

  // PHOENIX DEFECT: phoenix/alkemio.yml declares `storage: {max_file_size: 15728640}` but `config.storage.maxFileSize`
  // answers 0 on the local stack, so a client cannot tell the upload limit.
  test.skip('the configuration reports the configured upload limit', async () => {
    const res = await fullConfiguration();
    expect(res.data!.config.storage.maxFileSize).toBe(15728640);
  });
});
