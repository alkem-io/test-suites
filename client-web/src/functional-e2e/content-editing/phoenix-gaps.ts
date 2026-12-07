/**
 * The stand-ins this file held for legacy lib reads are gone: every content-editing walk runs on Phoenix reads.
 * The whiteboard walks use `whiteboard-collaboration/` (`whiteboard-peer.ts`, `readWhiteboardDocument`), the memo walk
 * `memo.helpers.ts` (`readMemoContent`), the office document walk `office-document.helpers.ts`
 * (`readCalloutOfficeDocument`, `readOfficeDocumentText`). Only the peer's type is still re-exported from here.
 */
export type { WhiteboardPeer } from '../whiteboard-collaboration/whiteboard-collaboration.helpers';
