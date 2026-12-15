# Test plan — upload a file reference, a media-gallery image and a message attachment, with a storage read-back (W2 journey 11)

> **Status:** Draft · **Depth:** Standard (storage contract + download access; files move to the file container in the rebuild), capped at the journey: 6 cases · **Source:** `docs/qa/server-rebuild/plan.md` § W2 row 11; client-net audit rows N2, N3, N4 and § 4 item 27; issue alkem-io/test-suites#721

> **On server-go (server-go `ccd5b48`, client-web `d44a8b193`, 2026-12-11):** RF-1 runs and passes again (D-3 and D-4 below are fixed); RF-2 stayed skipped on the wording of the refusal (D-5).
>
> **Since 2026-12-15 (server-go `8d96a74`, client-web `1f54b50c5`):** RF-2 runs and passes too. The client now words the refusal itself (D-5 is fixed, alkem-io/client-web#10780).
>
> **On Phoenix (2026-12-07):** MG-1 and MG-2 run and pass. RF-1 and RF-2 are skipped on two product defects (D-3, D-4 below). MA-1 and MA-2 were ported to the Matrix media upload on 2026-12-13 and pass on the local stack. Everything below this note describes the suite as designed against the legacy server, except the section *Phoenix port* at the end, which says what changed.

There is no diff. The basis is the plan, the audit, and product source read at client-web `origin/develop` @ `25ded1467` and server `origin/develop` @ `e120d25a1`. In the CRD client a callout is a **Post**. Before this suite **no browser test uploaded a file reference, a media-gallery image or a chat attachment** (audit N2/N3/N4 ABSENT). The storage API area (`server-api/…/storage/`) covers uploads and the document-access matrix over the API only. The `comment-images` forge walks (`client-web/tests/`) send images in comments, but never read the stored file back.

Every case has the same three-part oracle, through named `@alkemio/tests-lib` functions:
1. **Record.** The server holds a document for the upload with the expected MIME type (`MimeType` enum), size and end location (`temporaryLocation: false`). Readers: `readCalloutStoredFiles`, `readStoredDocument`, `readConversationStoredFiles`.
2. **Bytes.** The URL the server hands out serves the upload. `downloadStoredFile` checks the HTTP 200, the `Content-Type`, the size, and byte equality for documents. For images, file-service canonicalises the bytes (EXIF rotation, metadata strip; server `visual.service`), so the check is the served pixel dimensions against the upload's, plus the served size against the stored size.
3. **Access.** A member of the container who did **not** upload the file is served it; the uploader alone proves nothing, because every non-conversation document grants its creator access (server `document.service.authorization.ts`, creator rule). A signed-in user without access to the container (`non.space`) is refused the same URL with file-service's authorization denial, **403** (any other 4xx is a refusal for the wrong reason), and the refusal carries none of the file.

Uploads carry run-unique bytes, so a stale or deduplicated file cannot pass: a marker in the PDF text, and a run-derived pixel size for images.

## How to run
```bash
cd client-web
pnpm exec playwright test --config=config/playwright.config.nightly.ts --project="File uploads"   # RF-1/2, MG-1/2 (nightly, tier extended)
pnpm run test:local-stack --project="Local stack — message attachments"                         # MA-1/2 (@local-stack)
pnpm -C ../server-api exec vitest run --project contract                                          # lib shape case for the storage readers
```
- RF and MG each seed their own **private** L0 Space (`w2-j11-<area>-<uid>`), with `space.admin` as admin and member and `space.member` as a plain member. Teardown is `teardownScenario` in a file-level `afterAll`.
- MA registers two disposable users (`contributors-crud.helpers` › `registerDisposableUser`) and creates a two-member **GROUP** conversation over the API as the sender. A DIRECT conversation can be neither left nor deleted by anyone (`leaveConversation` → BAD_USER_INPUT; no actor holds DELETE). It would outlive the run. Teardown: both members leave, the walk polls until the conversation is gone, then both users are deleted with their Kratos identities.
- `space.member` is used read-only, as the member who did not upload. `non.space` is used read-only, as the refused downloader. No persona is mutated.
- MA needs the browser to reach the Matrix homeserver: chat goes browser → Matrix. The shared test cluster has no reachable homeserver (`chat-avatars.helpers` › `matrixSendPath`, alkem-io/infrastructure-provisioning#51), so MA is tagged `@local-stack`. The nightly drops it (`grepInvert`), and `config/playwright.config.local-stack.ts` runs it. On a stack whose homeserver does not answer, each case skips with the probe's reason.

## Risk
| # | Risk (in user terms) | Likelihood | Impact | Level | Drives |
|---|---|---|---|---|---|
| R1 | A file attached to a post is "uploaded" but the link serves nothing, another file, or a truncated one | Medium (rebuild: uploads go straight to the file container) | High | **High** | RF-1 |
| R2 | A file uploaded in a private Space can be downloaded by anyone signed in | Medium (rebuild: download gating moves to the file container) | High | **High** | RF-1, MG-1, MA-1 |
| R3 | A file type the platform refuses is stored anyway, or the user is told nothing | Low | Medium | Medium | RF-2, MA-2 |
| R4 | An image added to a media gallery is lost, or is served at the wrong size or type | Medium | Medium | Medium | MG-1 |
| R5 | A non-image is accepted into a gallery | Low | Low | Low | MG-2 |
| R6 | A chat attachment never reaches the conversation's storage, so the other member gets a dead link, or an outsider can fetch it | Medium (rebuild: attachments move from Synapse media to the file container) | High | **High** | MA-1 |
| R7 | A file stays in the temporary area and is never moved to its end location (the #10126 class) | Medium | Medium | Medium | RF-1, MG-1, MA-1 (`temporaryLocation: false`) |

Elevated-risk triggers present: [x] authorization/visibility · [x] cross-repo contract (client-web ↔ server ↔ file-service, the rebuild) · [ ] migration · [ ] breaking contract · [ ] infra/config · [ ] data-destructive · [ ] performance-sensitive.

## Existing coverage before this work
Searched test-suites `origin/develop` @ `ef405cc0`; every row below comes from a file that was opened.
- **API storage.** `server-api/…/storage/uploads.it-spec.ts` covers `uploadFileOnReference`, `uploadImageOnVisual` and `uploadFileOnStorageBucket` across organisation, Space and innovation-hub profiles. The `storage/auth/*-document-auth` matrix covers document privileges by Space privacy. All of it is API-only, none of it nightly in client-web, and none of it touches a media gallery or a conversation bucket.
- **Comment images.** `client-web/tests/comment-images-us{1,2,3}` covers image comments end to end in the UI, through the same messaging media route as chat. It reads no stored file back.
- **Banner / avatar upload (N1).** `space-banner/*` and `chat-avatars/*` check the uploaded `src` on screen. Not storage read-backs, and not in scope here.
- **Reuse.** The `chat-avatars` helpers (`openChatPanel`, `openConversation`, `chatPanel`, `matrixSendPath`) and `contributors-crud.helpers` › `registerDisposableUser` are reused. **0 existing tests need updating.**

## Personas and data
`space.admin` acts in RF and MG; `space.member` only downloads. MA's sender and recipient are disposable users. `non.space` is the outsider, used read-only. Data per file: one private Space with two posts (framing NONE for RF, MEDIA_GALLERY for MG), or one two-member group conversation (MA). Files are generated in memory per run (`file-uploads.helpers` › `pdfPayload`, `executablePayload`; the lib's `createPngFixture` for images), so no fixture file is committed.

## Scenario → test mapping
Techniques: **EP** file-type partition (accepted / refused) · **DT** viewer × access · **UC** use-case walk · **EG** error guess (temporary location, canonicalisation).

| ID | Scenario | Technique | Oracle | Automated by | Layer |
|---|---|---|---|---|---|
| RF-1 | Space admin, Edit Post › More options › Add another reference › Attach file (PDF), Save | UC, DT, EG | The row fills with the returned `/rest/storage/document/<id>` URL and the file's base name. Record: the reference `{name, uri}`, and exactly one document in the post's bucket with that URL, file name, `PDF`, the byte size and `temporaryLocation: false`. Bytes: identical, `application/pdf`, served to `space.admin` (uploader) and `space.member` (did not upload). Access: `non.space` refused (403). The reloaded post links the reference to the stored URL | `us1-reference-file.spec.ts` › RF-1 | UI + lib |
| RF-2 | Same row, a Windows executable is attached | EP | The bucket policy (read back) does not list its type. The upload grant is refused with `MIME_NOT_ALLOWED`, the message "This file type isn't allowed here." shows, the URL stays empty, and the bucket stays empty. Positive control: a PDF on the same row uploads. After Discard, only that control is stored | `us1-reference-file.spec.ts` › RF-2 | UI + lib |
| MG-1 | Space admin opens a media-gallery post, Add images (PNG) | UC, DT, EG | `addVisualToMediaGallery` and the upload answer without errors, and the image shows with its alt text. Record: exactly one visual with that alt text; its document (`readStoredDocument` by the id in the visual's URI) is `PNG` and `temporaryLocation: false`. Bytes: `image/png`, size = stored size, pixel size = uploaded, served to `space.admin` (uploader) and `space.member` (did not upload). Access: `non.space` refused (403) | `us2-media-gallery.spec.ts` › MG-1 | UI + lib |
| MG-2 | Same gallery affordance, a text file | EP | Warning "Unsupported file type"; the read-back shows no visual. Positive control: a PNG then goes through and is the only visual | `us2-media-gallery.spec.ts` › MG-2 | UI + lib |
| MA-1 | Sender attaches a PDF in the conversation and sends it; the recipient opens the thread | UC, DT | The staged chip shows, the messaging media upload answers 200, and the chip clears. Record (polled; the server places the file when the message event returns from Matrix): exactly one document in the conversation bucket, with the file name, `PDF`, the size and `temporaryLocation: false`; the room's messages carry exactly that attachment. Bytes: identical for the recipient. Access: `non.space` refused (403). The recipient's fresh thread offers "Download <name>": its link reads this conversation's bucket, serves the recipient the identical bytes, and is refused to `non.space` | `us3-message-attachment.spec.ts` › MA-1 (`@local-stack`) | UI + lib |
| MA-2 | Sender attaches a Windows executable | EP | Alert "<name> has an unsupported file type.", nothing staged. Positive control: a PDF stages and is removed. No request reached the media upload route, and the bucket count is unchanged | `us3-message-attachment.spec.ts` › MA-2 (`@local-stack`) | UI + lib |
| — | API upload / document-access matrix | — | — | `server-api/…/storage/**` | covered (API) |
| — | Image comments (paste, drop, pick, limits) | — | — | `client-web/tests/comment-images-us*` | covered (UI) |

DT matrix: a member of the container who did not upload the file (`space.member`; the conversation's recipient) gets the bytes, and so does the uploader (`space.admin`), whose access comes from the creator rule and so cannot stand in for a member. Conversation attachments carry no creator rule, so MA-1's recipient is the member row. A signed-in outsider (`non.space`) is refused with 403, in RF-1, MG-1 and MA-1 (both the document URL and the UI's link).

### Regression guards
- **RF-1:** the reference saved with a URL but no document behind it; a document left in temporary storage; a download serving other or truncated bytes or the wrong type; private-Space files downloadable by any signed-in user.
- **RF-2 / MG-2 / MA-2:** a refused type stored anyway, or refused silently. Each has a positive control on the same affordance, so a broken picker cannot pass as a refusal.
- **MG-1:** a gallery image lost after upload, served as another type or size, or public.
- **MA-1:** an attachment left in the Matrix staging bucket (the server's MOVE never ran), a message without its attachment, the recipient's link pointing at another bucket or serving nothing, an outsider able to fetch it.

## Not covered — known gaps
| Scenario | Why not automated | Where it belongs |
|---|---|---|
| Size limit (oversize) for references and attachments | A refusal needs a file above the bucket limit (15 MiB for a callout bucket, 50 MiB for chat). The client refuses it before upload (`file-size-error`, `errorTooLarge`), so the server limit would stay unproven. Comment images already cover the composer's size refusal (`comment-images-us3` US3-AS5) | server-api storage, a size-boundary it-spec |
| A reference file added while **creating** a post (temporary upload relocated on save) | The edit path uploads permanently. The create path's relocation is the #10126 class and deserves its own case | follow-up case, P2 |
| Reference file on a response (post contribution) | Same component and contract as RF-1 | — |
| Media-gallery video | Same affordance; video fixtures are heavy | follow-up, P3 |
| Deleting a reference or gallery image removes the stored document | No read-back of deletion exists anywhere (coverage map, orphan-free deletion) | orphan-free deletion area |
| Chat attachment on the shared test cluster | Environment: no reachable Matrix homeserver from the browser | `@local-stack` until infrastructure-provisioning#51 |
| Server-side type refusal for a media-gallery visual and a chat attachment | MG-2 and MA-2 prove only that the **client** refuses before sending (warning / alert, no visual, no upload request). Whether the server or file-service would refuse a `.txt` visual or an `.exe` on `/rest/messaging/media/upload` is unproven, and it matters because the rebuild moves uploads straight to the file container. Only RF-2 exercises a server refusal (the callout bucket's `allowedMimeTypes`) | server-api storage: an upload of a refused type to a gallery visual and to the messaging media route |

**Non-functional.**
- *Security:* access is covered for one outsider per case. The full privilege matrix stays in server-api `storage/auth`.
- *Compatibility:* desktop 1920×1080 only.
- *Accessibility:* not assessed here. The affordances are found by their accessible names ("Attach file", "Add images", "Attach files", "Download <name>").

## Product observations (drafts, not filed)
| # | Observation | Severity | Evidence |
|---|---|---|---|
| D-1 | `MediaGallery.storageBucket` always resolves `null`. The field is declared in the schema, but the server has no field resolver for it and the relation is not eager (`media.gallery.entity.ts`, `media.gallery.resolver.fields.ts`). A client cannot read a gallery's bucket, its policy or its documents through the field. Reproduced: a gallery with one uploaded image reads `storageBucket: null` as the platform admin | Minor (API) | MG-1 first run; worked around with `readStoredDocument` by the visual's URI |
| D-2 | A DIRECT conversation can be neither deleted (no actor, the platform admin included, holds DELETE) nor left (`Cannot remove members from a non-group conversation`). A DIRECT conversation therefore outlives any test, and any user who no longer wants it. Possibly by design (Matrix DM semantics); needs a product ruling | Question | MA runs 1–3 (DIRECT) |

| D-3 | **Phoenix.** Edit Post offers no "Attach file" on a reference row. The dialog reads the post's upload verdict with `node(id: <post>) { ... on Post { can { privileges } } }`, and Phoenix answers `UNAVAILABLE` at `node.can.privileges` with `node: null`, while `post(id: <post>) { can { privileges } }` answers the list (with `FILE_UPLOAD`) for the same viewer. Without a verdict the client shows no upload control and no message. Create Post is not affected (it reads the space's storage) | Major: no file can be attached to an existing post | RF-1/RF-2, 2026-12-07. Fixed: RF-1 runs since 2026-12-11 |
| D-4 | **Client.** A reference whose URL is an uploaded file is saved as `https:///api/files/<id>`: the row holds `/api/files/<id>`, the save runs `ensureHttps` over it (`CalloutFormConnector`, `calloutFormMapper`) and sends `upsertLink(uri: "https:///api/files/<id>")`. The post then renders a link that resolves to `https://api/files/<id>`. Reproduced on Create Post with no intervention, and on Edit Post with D-3's read answered by hand | Major: every file reference on a post is a dead link | RF-1 probe and a Create Post walk, 2026-12-07 |
| D-5 | **Client / Phoenix (wording).** A refused file type shows the toast "MIME_NOT_ALLOWED" with a "Contact Support" link. Phoenix refuses at the grant with `message: "MIME_NOT_ALLOWED"`, code `VALIDATION`, and the client shows a VALIDATION message as it is. Nothing is stored, which is right | Minor | RF-2 probe and a Create Post walk, 2026-12-07. Fixed by alkem-io/client-web#10780: the client shows "This file type isn't allowed here."; RF-2 asserts that text |
| D-6 | **Question.** A file attached while creating a post is uploaded to the space (`requestUpload(owner: <space>)`) and stays there: `files(<post>)` is empty after the post is created, `files(<space>)` lists it. Whether that is the intended end location on Phoenix needs a ruling (the legacy relocation is the #10126 class) | Question | Create Post walk, 2026-12-07 |

## Open rulings for the lead
| # | Question | Provisional default |
|---|---|---|
| R-1 | Is an image served canonicalised (not byte-identical) the contract the rebuild keeps? | yes; MG-1 asserts type, size against the record, and pixel size |
| R-2 | Is the chat attachment link (`/rest/storage/file/by-reference?bucketId=…&ref=…`) part of the contract, or is the document URL? | the user-visible link must serve the bytes from the conversation bucket; MA-1 does not pin its shape |
| R-3 | MA runs on a GROUP of two because a DIRECT conversation cannot be cleaned up (D-2). Is that acceptable for N4? | yes |

**What this proves, and what it does not.** When green, the suite proves this on the deployed stack:
- a Space admin's browser can attach a document to a post and add an image to a gallery;
- a chat member's browser can send a document (local stack);
- the server records each upload, in its end location;
- each URL serves the upload (identical bytes for documents; same type and pixel size for images), and refuses a signed-in outsider with 403;
- each URL is served to a member who did not upload it (RF-1, MG-1: `space.member`; MA-1: the recipient), not only to the uploader;
- the **server** refuses an executable as a post reference without storing anything;
- the **client** refuses an executable chat attachment and a non-image gallery item before anything is sent, and nothing is stored.

It does **not** prove:
- that the server refuses a non-image gallery visual or an executable chat attachment (only the client is exercised; see *Not covered*);
- that RF and MG pass on test-alkem.io (not yet run; see *Build notes*);
- server-side size limits;
- relocation from the temporary area on create;
- deletion of stored files.

## Build notes (2026-11-12)

**Files.** `file-uploads.helpers.ts`, `us1-reference-file.spec.ts`, `us2-media-gallery.spec.ts`, `us3-message-attachment.spec.ts`. Lib (`lib/src/scenario/functions/storage/stored-files.ts`, documents in `lib/src/scenario/graphql/queries/storage/`): `readCalloutStoredFiles`, `readStoredDocument`, `storedDocumentIdOf`, `downloadStoredFile` (RAW), `readConversationStoredFiles`, `createConversation`, `leaveConversation`. The `MimeType` enum is re-exported, and each new name and enum member is listed in `lib-contract.it-spec.ts`, with one storage shape case. The generated lib types were regenerated from server `develop`'s committed `schema.graphql`, which also brings in develop's platform-promote additions. Registered as nightly project `File uploads` (tier `extended`) and local-stack project `Local stack — message attachments`.

**Local runs** (local develop stack: server `e120d25a1`, client-web `25ded1467`; branded Chrome, headless), 2026-11-12. Run 1: `File uploads` 4/4, local stack 2/2. Run 2: `File uploads` 4/4, local stack 2/2. Both Spaces were removed in each run, and the group conversation and both users were removed with it. test-alkem.io has not been run yet (#721 asks for two green runs there for RF/MG).

**CI precedent for REST content reads.** RF-1, MG-1 and MA-1 read file bytes over the storage REST route (`downloadStoredFile`). The house precedent skips such reads on CI: `server-api/…/storage/uploads.it-spec.ts` gates `read uploaded file` / `read uploaded visual` on `!process.env.CI` (`docs/qa-knowledge/harness.md`, "Document content reads … are skipped on CI"), and the reason was never recorded. The nightly `File uploads` project runs these reads from the CI runner against test-alkem.io, so the two test-alkem.io runs #721 asks for are the first proof that this works there. If they fail on the REST read, record the cause here before changing any oracle.

**QA challenge fixes (2026-11-13, static only, not yet run).** The positive download in RF-1 and MG-1 is repeated as `space.member`, now a plain member of the seeded Space, because the uploader is served by the document's creator rule and cannot show that members are. `expectDownloadRefused` now requires 403 (file-service `serveAuthorizedDocument`) instead of any 4xx. Neither change has run on a stack, and neither has its own red-proof yet. If `space.member` is refused, that is a product finding (members cannot open a file attached to a post), not a test to loosen.

**Red-proof (each oracle made to fail once, then restored).**

| Case | Mutation | Failed at |
|---|---|---|
| RF-1 | compare the served file with another run's PDF | `served size of …` |
| RF-2 | attach the accepted PDF instead of the executable | `the server refuses the upload` |
| MG-1 | expect another pixel size | `served pixel dimensions` |
| MG-2 | pick the PNG instead of the text file | the "Unsupported file type" warning (not shown) |
| MA-1 | request the media address behind the recipient's link as the outsider (the link itself holds an in-page copy) | `an outsider is refused the media address` (404, expected 200) |
| MA-2 | attach the PDF instead of the executable | the unsupported-type alert (not shown) |

## Phoenix port (2026-12-07)

Run against the Phoenix local stack (phoenix `78226a9`, client-web `60a2f211f`), branded Chrome, headless.

**What the client sends now.** An upload is two requests: the `requestUpload` mutation (core's grant: a token and the bucket URL), then one PUT of the bytes to `/api/storage/<bucket>/files`, answered `201 { id, mime, size, reused }`. A reference file names the post as owner with destination `attachment`; a gallery image names the gallery post with destination `gallery`, and that one upload also adds the image to the gallery (no `addVisualToMediaGallery`). A file is served at `/api/files/<id>`. `file-uploads.helpers` › `uploadAnswered` / `uploadGrantAnswered` / `expectUploadAccepted` wait for those requests; the multipart wait is gone.

**Oracles that changed, and why.**
- The served URL is `/api/files/<id>`, where `<id>` is the id the PUT answered. RF-1 and MG-1 now tie the stored record to that id.
- RF-1 waits for `upsertLink` on Save: on Phoenix a reference is a link of the post, and a save that changes nothing else sends no `updatePost`.
- RF-2 expects the refusal at the grant to be exactly `MIME_NOT_ALLOWED` (it was "some GraphQL error"). The client knows no type limit for a post (`config.storage.allowedMime` is empty), so the server's refusal is the only one.
- MG-1's image is still canonicalised on upload (a 236-byte PNG is stored as 463 bytes), so the image read-back is unchanged. The outsider is still refused with 403 (`{"error":"file_access_denied"}`).

**Results.**

| Case | State | Evidence |
|---|---|---|
| MG-1 | passes | two runs; grant and PUT 201; one image with the uploaded alt text and the published file id; `image/png` at the uploaded pixel size for `space.admin` and `space.member`; 403 for `non.space` |
| MG-2 | passes | two runs; "Unsupported file type" shown, no image added; the control PNG is the only image |
| RF-1 | **runs since 2026-12-11** (server-go `ccd5b48`, client-web `d44a8b193`, 2026-12-11); on 2026-12-07: skipped, D-3 then D-4 | no "Attach file" in Edit Post. With D-3's read answered by hand in a probe, every step passes except the two that D-4 breaks: the stored reference and the rendered link are `https:///api/files/<id>`. The file itself is stored once on the post and served byte-identical to `space.admin` and `space.member`, and refused (403) to `non.space` |
| RF-2 | **runs since 2026-12-15** (server-go `8d96a74`, client-web `1f54b50c5`); on 2026-12-07: skipped, D-3 (D-5 behind it) | the grant is refused with `MIME_NOT_ALLOWED`, the message "This file type isn't allowed here." shows, the URL stays empty, nothing is stored, the control PDF uploads, and after Discard only the control is stored. On 2026-12-07 there was no "Attach file" in Edit Post (D-3) and the toast read `MIME_NOT_ALLOWED` (D-5) |
| MA-1, MA-2 | pass (2026-12-13) | `@local-stack`, outside the nightly. Ported: the upload is `POST /_matrix/media/v3/upload`; the recipient's link holds an in-page copy (`blob:`), so its bytes are read inside the page and its `download` attribute gives the name; the media address behind it serves the recipient the sent bytes and answers an outsider 404. Open observation: the conversation's file listing answers `name: null` for the attachment although the file is stored under its name. |

The probe answered `NativeStorageOwner` for the admin's page with the privileges `post(id)` serves; it lived in an untracked copy of the spec and is not in the suite.
