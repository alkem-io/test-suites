// Not ported yet. Virtual contributors can be created since phoenix develop 78226a9 (`createAgent`); create, update and
// knowledge conversion are covered in vc-lifecycle.it-spec.ts. The cases below also need a VC to be deleted, which
// Phoenix does not serve (PHOENIX GAP: `parkActor` refuses a virtual contributor).
// The legacy case bodies are in git history (`git show HEAD:server-api/src/functional-api/contributor-management/virtual-contributor/vc.it-spec.ts`); every title is kept below.
describe.skip('Virtual Contributor', () => {
  test.skip('should not delete user who hosts an account', () => {});
  test.skip('should return invitations after virtual contributor is removed', () => {});
  test.skip('query virtual contributor data', () => {});
});
