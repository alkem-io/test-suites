/**
 * Document post templates — template/post isolation (workspace#085): applying a document template copies the
 * template's content into a new document that owns its own backing file, and editing that copy changes nothing else.
 *
 * PHOENIX GAP (whole file): a document post template cannot be created through Phoenix's API. A legacy CALLOUT
 * template framed by a Collabora document is a Phoenix POST (or DOCUMENT) template, and
 * `createTemplate(scope, kind: POST | DOCUMENT, init: { section: { value } })` answers UNAVAILABLE — core log
 * "createTemplate transaction: this template kind needs a structural body: unavailable" (template_write.go; reproduced
 * by the templates/ port, see .scratch-reports/callouts.templates.md). Phoenix has no save-as-template mutation either,
 * so there is no template carrying an uploaded office document to apply, copy or edit. The office-document primitives
 * these cases need (office flag, blank and imported office documents, REPLACE_CONTENT, byte hashes) are in
 * collabora.request.params.ts and proven by collabora-editor-url.it-spec.ts.
 */
describe('document post templates - template and post content are independent', () => {
  test.skip('AC1: the template carries the uploaded content', () => {});

  test.skip('AC2: two posts from one template have three distinct files, all with the fixture content', () => {});

  test.skip("US2: the member's post gets a document that member can edit", () => {});

  test.skip('AC3: editing one post changes only that post', () => {});

  test.skip('AC6: a foreign source is refused, and nothing is persisted', () => {});
});
