import { describeLevelActivity } from './activity-level.suite';

/** The subspace activity log on Phoenix (`spaceActivity`); the cases live in activity-level.suite.ts. */
describeLevelActivity(1, 'subspace-activity', {
  log: 'Activity logs - Subspace',
  fresh: 'should return empty arrays',
  draft: 'should NOT return CALLOUT_PUBLISHED, when created',
  memberJoined: 'should return MEMBER_JOINED, when user assigned from Admin or individually joined',
  allKinds: 'should return CALLOUT_PUBLISHED, POST_CREATED, POST_COMMENT, DISCUSSION_COMMENT, WHITEBOARD_CREATED',
  access: 'Access to Activity logs - Subspace',
  privateParent: 'DDT user privileges to Public Subspace activity logs of Private Space',
  privateReaders: 'User: "$userRole" get message: "$message", when intend to access Public Subspace activity logs of a Private space',
  privateRefused: 'User: "$userRole" is refused with the generic code, when intend to access Public Subspace activity logs of a Private space',
  publicParent: 'DDT user privileges to Public Subspace activity logs of Public Space',
  publicReaders: 'User: "$userRole" get message: "$message", when intend to access Public Subspace activity logs of a Public space',
});
