 
import {
  createPost,
  deletePost,
  execute,
  PostKind,
  resolveActorCookie,
  setEvent,
  testConfig,
  TestUser,
  updatePost,
  type GraphqlActor,
  type GraphqlResult,
} from '@alkemio/tests-lib';

/**
 * Calendar events on Phoenix: a legacy calendar event is a post of kind `event` in the space (the space IS the
 * calendar: `getSpaceCalendarId` answers the space id). Its schedule is set at creation (blueprint data
 * `starts_at/ends_at/timezone` or `starts_on/ends_on`) and changed with `setEvent`, which takes the whole schedule each
 * time. `EventContent` serves `startsAt/endsAt` (timed) or `startsOn/endsOn` (all-day, inclusive last day),
 * `type`, and `calendarLinks` (google, outlook, ics). The ICS download is `GET /calendar/event/<id>/ics` with the
 * session cookie (anonymous: 302 to /login; no READ: 404).
 *
 * The legacy event shape is derived from that read so the specs keep their assertions: `wholeDay` = allDay,
 * `durationMinutes` = end − start (all-day: days between first and last day × 1440, the legacy End−Start offset),
 * `durationDays` = whole days of that offset, `multipleDays` = durationDays > 0.
 */

/** Legacy CalendarEventType. Phoenix (since f391652) stores it as the platform's lower-case `core.event_type` choice; upper case is VALIDATION. */
export const CalendarEventType = {
  Event: 'EVENT',
  Meeting: 'MEETING',
  Deadline: 'DEADLINE',
  Milestone: 'MILESTONE',
  Training: 'TRAINING',
  Other: 'OTHER',
} as const;
export type CalendarEventType = (typeof CalendarEventType)[keyof typeof CalendarEventType];

export interface CalendarEventLocation {
  city?: string;
  country?: string;
}

export interface CalendarEventData {
  displayName?: string;
  description?: string;
  startDate: string;
  durationMinutes: number;
  durationDays?: number;
  multipleDays: boolean;
  wholeDay: boolean;
  type?: CalendarEventType | string;
  location?: CalendarEventLocation;
}

export type LegacyCalendarEvent = {
  id: string;
  profile: { displayName: string; description: string | null };
  wholeDay: boolean;
  startDate: string;
  durationMinutes: number;
  durationDays: number;
  multipleDays: boolean;
  type: string | null;
  location: string | null;
  googleCalendarUrl?: string;
  outlookCalendarUrl?: string;
  icsDownloadUrl?: string;
};

const EVENT_FIELDS = `
  id
  about { displayName description }
  content {
    ... on EventContent {
      startsAt endsAt startsOn endsOn allDay timezone location type rollUp
      calendarLinks { provider url }
    }
  }`;

const DAY = 24 * 60 * 60 * 1000;
const dateOnly = (iso: string) => iso.slice(0, 10);
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** The legacy view of a Phoenix event post. */
export const asLegacyEvent = (post: any): LegacyCalendarEvent | undefined => {
  if (!post) return undefined;
  const c = post.content ?? {};
  const link = (provider: string) => c.calendarLinks?.find((l: any) => l.provider === provider)?.url as string | undefined;
  let startDate: string;
  let durationMinutes: number;
  if (c.allDay) {
    startDate = `${c.startsOn}T00:00:00.000Z`;
    durationMinutes = Math.round((Date.parse(`${c.endsOn ?? c.startsOn}T00:00:00Z`) - Date.parse(startDate)) / 60000);
  } else {
    startDate = new Date(c.startsAt).toISOString();
    durationMinutes = c.endsAt ? Math.round((Date.parse(c.endsAt) - Date.parse(c.startsAt)) / 60000) : 0;
  }
  const durationDays = Math.floor(durationMinutes / 1440);
  return {
    id: post.id,
    profile: { displayName: post.about?.displayName, description: post.about?.description ?? null },
    wholeDay: !!c.allDay,
    startDate,
    durationMinutes,
    durationDays,
    multipleDays: durationDays > 0,
    type: c.type ? String(c.type).toUpperCase() : null,
    location: c.location ?? null,
    googleCalendarUrl: link('google'),
    outlookCalendarUrl: link('outlook'),
    icsDownloadUrl: link('ics'),
  };
};

/** The schedule of a legacy event as Phoenix event data (blueprint `data` keys, snake_case). */
const schedule = (e: Pick<CalendarEventData, 'startDate' | 'durationMinutes' | 'durationDays' | 'wholeDay'>) => {
  if (e.wholeDay) {
    const first = dateOnly(e.startDate);
    const days = e.durationDays ?? Math.floor(e.durationMinutes / 1440);
    return { starts_on: first, ends_on: addDays(first, days) };
  }
  const start = Date.parse(e.startDate);
  return {
    starts_at: new Date(start).toISOString(),
    ends_at: new Date(start + e.durationMinutes * 60000).toISOString(),
    timezone: 'UTC',
  };
};

/** Phoenix's event types are the platform's `core.event_type` choices, lower case (`event`, `meeting`, …). */
const eventType = (type?: string) => type?.toLowerCase();

const eventInput = (s: ReturnType<typeof schedule>, extra: { type?: string; location?: CalendarEventLocation }) =>
  'starts_on' in s
    ? { allDay: true, startsOn: s.starts_on, endsOn: s.ends_on, type: eventType(extra.type), location: locationText(extra.location) }
    : { startsAt: s.starts_at, endsAt: s.ends_at, timezone: s.timezone, type: eventType(extra.type), location: locationText(extra.location) };

const locationText = (l?: CalendarEventLocation) => (l ? [l.city, l.country].filter(Boolean).join(', ') || undefined : undefined);

/** Reads one event post (the legacy `lookup.calendarEvent`). */
export const getCalendarEventById = async (eventId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result: GraphqlResult<any> = await execute(`query CalendarEvent($id: UUID!) { post(id: $id) { ${EVENT_FIELDS} } }` as any, { id: eventId }, userRole);
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  return { data: { lookup: { calendarEvent: asLegacyEvent((result as any).data.post) } }, error: undefined };
};

/** The space IS the calendar on Phoenix. */
export const getSpaceCalendarId = async (spaceId: string) => ({
  data: { lookup: { space: { collaboration: { timeline: { calendar: { id: spaceId } } } } } },
  error: undefined,
});

/** The space's events (Phoenix `spaceEvents`), legacy-shaped. */
export const getCalendarEvents = async (spaceId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result: GraphqlResult<any> = await execute(
    `query SpaceEventsLite($space: UUID!) { spaceEvents(space: $space, first: 500) { totalCount edges { node { ${EVENT_FIELDS} } } } }` as any,
    { space: spaceId },
    userRole
  );
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  const events: LegacyCalendarEvent[] = (result as any).data.spaceEvents.edges.map((e: any) => asLegacyEvent(e.node)!);
  return { data: { lookup: { space: { collaboration: { timeline: { calendar: { id: spaceId, events } } } } } }, error: undefined };
};

/** Creates an event post in the space (`calendarId` is the space id) and returns the legacy shape. */
export const createCalendarEventOnCalendar = async (
  calendarId: string,
  data: CalendarEventData,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  const s = schedule(data);
  const created = await createPost(
    {
      parent: calendarId,
      displayName: data.displayName ?? 'Calendar event',
      description: data.description,
      kind: PostKind.EVENT,
      publish: true,
      data: s,
    },
    userRole
  );
  if ('error' in created && created.error) return { error: created.error, data: undefined };
  const id = (created as any).data.createPost.node.id as string;
  if (data.type || data.location) {
    const set = await setEvent(id, eventInput(s, { type: data.type, location: data.location }) as any, userRole);
    if ('error' in set && set.error) return { error: set.error, data: undefined };
  }
  const read = await getCalendarEventById(id, userRole);
  return { data: { createEventOnCalendar: read.data?.lookup.calendarEvent }, error: read.error };
};

/** Updates an event: About through updatePost, the schedule (and type/location) through setEvent. */
export const updateCalendarEvent = async (
  eventId: string,
  data: Partial<CalendarEventData> & Pick<CalendarEventData, 'startDate' | 'durationMinutes' | 'multipleDays' | 'wholeDay'>,
  userRole: GraphqlActor = TestUser.GLOBAL_ADMIN
) => {
  if (data.displayName !== undefined || data.description !== undefined) {
    const about = await updatePost(eventId, { about: { displayName: data.displayName, description: data.description } }, userRole);
    if ('error' in about && about.error) return { error: about.error, data: undefined };
  }
  const set = await setEvent(eventId, eventInput(schedule(data), { type: data.type, location: data.location }) as any, userRole);
  if ('error' in set && set.error) return { error: set.error, data: undefined };
  const read = await getCalendarEventById(eventId, userRole);
  return { data: { updateCalendarEvent: read.data?.lookup.calendarEvent }, error: read.error };
};

export const deleteCalendarEvent = async (eventId: string, userRole: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const result = await deletePost(eventId, userRole);
  if ('error' in result && result.error) return { error: result.error, data: undefined };
  return { data: { deleteCalendarEvent: { id: (result as any).data.deletePost.deletedId as string } }, error: undefined };
};

/** GET the event's ICS file as `actor` (session cookie; redirects are not followed). */
export const downloadIcsFile = async (eventId: string, actor: GraphqlActor = TestUser.GLOBAL_ADMIN) => {
  const cookie = await resolveActorCookie(actor);
  const response = await fetch(`${testConfig.baseUrl}/calendar/event/${eventId}/ics`, {
    headers: cookie ? { cookie } : {},
    redirect: 'manual',
  });
  return {
    status: response.status,
    contentType: response.headers.get('content-type') ?? '',
    redirectUrl: response.headers.get('location') ?? undefined,
    body: await response.text(),
  };
};
