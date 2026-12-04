import { describeLevelActivity } from './activity-level.suite';

/** The space activity log on Phoenix (`spaceActivity`); the cases live in activity-level.suite.ts. */
describeLevelActivity(0, 'space-activity', {
  log: 'Activity logs - Space',
  fresh: 'should return only memberJoined',
  draft: 'should NOT return CALLOUT_PUBLISHED, when created',
  memberJoined: 'should return MEMBER_JOINED, when user assigned from Admin or individually joined',
  allKinds: 'should return CALLOUT_PUBLISHED, POST_CREATED, POST_COMMENT, DISCUSSION_COMMENT, WHITEBOARD_CREATED',
  access: 'Access to Activity logs - Space',
  privateParent: 'DDT user privileges to Private Space activity logs',
  privateReaders: 'User: "$userRole" get message: "$message", when intend to access Private space activity logs',
  privateRefused: 'User: "$userRole" is refused with the generic code, when intend to access Private space activity logs',
  publicParent: 'DDT user privileges to Public Space activity logs',
  publicReaders: 'User: "$userRole" get message: "$message", when intend to access Public space activity logs',
});
