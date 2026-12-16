import { PhoenixErrorCode, testConfig, UniqueIDGenerator } from '@alkemio/tests-lib';
import { TestUser } from '@alkemio/tests-lib';
import {
  CalendarEventType,
  createCalendarEventOnCalendar,
  deleteCalendarEvent,
  downloadIcsFile,
  getCalendarEventById,
  getCalendarEvents,
  getSpaceCalendarId,
  updateCalendarEvent,
} from './calendar.request.params';
import { TestScenarioConfig, TestScenarioFactory, OrganizationWithSpaceModel } from '@alkemio/tests-lib/legacy/scenario';

/**
 * Phoenix: an event is a post of kind `event` in the space (the space is the calendar); see calendar.request.params.ts
 * for how the legacy event shape is read from `EventContent`. Rules: docs/qa/server-rebuild/knowledge/calendar.md.
 */

const uniqueId = UniqueIDGenerator.getID();
let baseScenario: OrganizationWithSpaceModel;
let calendarId: string;

const scenarioConfig: TestScenarioConfig = {
  name: `cal-evt-${uniqueId}`,
  space: {
    collaboration: {
      addTutorialCallouts: false,
    },
    community: {
      admins: [TestUser.SPACE_ADMIN],
      members: [TestUser.SPACE_ADMIN],
    },
  },
};

beforeAll(async () => {
  baseScenario = await TestScenarioFactory.createBaseScenario(scenarioConfig);

  const calendarRes = await getSpaceCalendarId(baseScenario.space.id);
  calendarId =
    calendarRes.data?.lookup?.space?.collaboration?.timeline?.calendar?.id ??
    '';
  expect(calendarId).not.toBe('');
});

afterAll(async () => {
  await TestScenarioFactory.cleanUpBaseScenario(baseScenario);
});

describe('Calendar Events - Create', () => {
  test('should create a timed calendar event', async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `Timed Event ${uniqueId}`,
      description: 'A timed test event with **markdown**',
      startDate: '2026-04-15T14:00:00.000Z',
      durationMinutes: 120,
      multipleDays: false,
      wholeDay: false,
      type: CalendarEventType.Event,
      location: {
        city: 'Amsterdam',
        country: 'Netherlands',
      },
    });

    const event = res.data?.createEventOnCalendar;
    expect(event).toBeDefined();
    expect(event?.id).toBeDefined();
    expect(event?.profile.displayName).toBe(`Timed Event ${uniqueId}`);
    expect(event?.wholeDay).toBe(false);
    expect(event?.durationMinutes).toBe(120);
    expect(event?.type).toBe(CalendarEventType.Event);

    await deleteCalendarEvent(event!.id);
  });

  test('should create a whole-day calendar event', async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `Whole Day Event ${uniqueId}`,
      description: 'An all-day test event',
      startDate: '2026-04-20T00:00:00.000Z',
      durationMinutes: 1440,
      durationDays: 1,
      multipleDays: false,
      wholeDay: true,
      type: CalendarEventType.Event,
    });

    const event = res.data?.createEventOnCalendar;
    expect(event).toBeDefined();
    expect(event?.id).toBeDefined();
    expect(event?.wholeDay).toBe(true);

    await deleteCalendarEvent(event!.id);
  });

  test('should create a multi-day calendar event', async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `Multi Day Event ${uniqueId}`,
      description: 'A multi-day test event',
      startDate: '2026-05-01T00:00:00.000Z',
      durationMinutes: 4320,
      durationDays: 3,
      multipleDays: true,
      wholeDay: true,
      type: CalendarEventType.Training,
    });

    const event = res.data?.createEventOnCalendar;
    expect(event).toBeDefined();
    expect(event?.multipleDays).toBe(true);
    expect(event?.durationDays).toBe(3);
    expect(event?.type).toBe(CalendarEventType.Training);

    await deleteCalendarEvent(event!.id);
  });
});

describe('Calendar Events - Query, Update, Delete', () => {
  let timedEventId: string;

  beforeAll(async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `CRUD Timed Event ${uniqueId}`,
      description: 'A timed test event',
      startDate: '2026-04-15T14:00:00.000Z',
      durationMinutes: 120,
      multipleDays: false,
      wholeDay: false,
      type: CalendarEventType.Event,
      location: {
        city: 'Amsterdam',
        country: 'Netherlands',
      },
    });
    const event = res.data?.createEventOnCalendar;
    expect(event?.id).toBeDefined();
    timedEventId = event!.id;
  });

  afterAll(async () => {
    if (timedEventId) await deleteCalendarEvent(timedEventId);
  });

  test('should query calendar events for a space', async () => {
    const res = await getCalendarEvents(baseScenario.space.id);

    const calendar = res.data?.lookup?.space?.collaboration?.timeline?.calendar;
    expect(calendar).toBeDefined();
    expect(calendar?.events).toBeDefined();
    expect(calendar!.events.length).toBeGreaterThanOrEqual(1);

    const timedEvent = calendar!.events.find(e => e.id === timedEventId);
    expect(timedEvent).toBeDefined();
    expect(timedEvent?.profile.displayName).toContain('CRUD Timed Event');
  });

  test('should query a single calendar event by ID', async () => {
    const res = await getCalendarEventById(timedEventId);
    const event = res.data?.lookup?.calendarEvent;
    expect(event).toBeDefined();
    expect(event?.id).toBe(timedEventId);
    expect(event?.profile.displayName).toContain('CRUD Timed Event');
  });

  test('should update a calendar event', async () => {
    const res = await updateCalendarEvent(timedEventId, {
      displayName: `Updated Timed Event ${uniqueId}`,
      description: 'Updated description',
      startDate: '2026-04-16T10:00:00.000Z',
      durationMinutes: 60,
      multipleDays: false,
      wholeDay: false,
      location: {
        city: 'Berlin',
        country: 'Germany',
      },
    });

    const event = res.data?.updateCalendarEvent;
    expect(event).toBeDefined();
    expect(event?.profile.displayName).toBe(`Updated Timed Event ${uniqueId}`);
    expect(event?.durationMinutes).toBe(60);
  });

  test('should delete a calendar event', async () => {
    const createRes = await createCalendarEventOnCalendar(calendarId, {
      displayName: `Temp Event ${uniqueId}`,
      startDate: '2026-06-01T00:00:00.000Z',
      durationMinutes: 30,
      multipleDays: false,
      wholeDay: false,
    });
    const tempEventId = createRes.data?.createEventOnCalendar?.id;
    expect(tempEventId).toBeDefined();

    const deleteRes = await deleteCalendarEvent(tempEventId!);
    expect(deleteRes.data?.deleteCalendarEvent?.id).toBe(tempEventId);

    // Verify it's gone — lookup of deleted event returns error or undefined
    const getRes = await getCalendarEventById(tempEventId!);
    const event = getRes.data?.lookup?.calendarEvent;
    expect(event == null || getRes.error).toBeTruthy();
  });
});

describe('Calendar Events - Add to Calendar URLs', () => {
  let timedEventId: string;
  let wholeDayEventId: string;

  beforeAll(async () => {
    const timedRes = await createCalendarEventOnCalendar(calendarId, {
      displayName: `URL Timed Event ${uniqueId}`,
      description: 'Event for URL testing',
      startDate: '2026-07-10T14:00:00.000Z',
      durationMinutes: 90,
      multipleDays: false,
      wholeDay: false,
      type: CalendarEventType.Meeting,
      location: {
        city: 'Amsterdam',
        country: 'Netherlands',
      },
    });
    const timedEvent = timedRes.data?.createEventOnCalendar;
    expect(timedEvent?.id).toBeDefined();
    timedEventId = timedEvent!.id;

    const wholeDayRes = await createCalendarEventOnCalendar(calendarId, {
      displayName: `URL Whole Day ${uniqueId}`,
      description: 'Whole day event for URL testing',
      startDate: '2026-07-15T00:00:00.000Z',
      durationMinutes: 1440,
      durationDays: 1,
      multipleDays: false,
      wholeDay: true,
      type: CalendarEventType.Event,
    });
    const wholeDayEvent = wholeDayRes.data?.createEventOnCalendar;
    expect(wholeDayEvent?.id).toBeDefined();
    wholeDayEventId = wholeDayEvent!.id;
  });

  afterAll(async () => {
    if (timedEventId) await deleteCalendarEvent(timedEventId);
    if (wholeDayEventId) await deleteCalendarEvent(wholeDayEventId);
  });

  test('should return googleCalendarUrl for a timed event', async () => {
    const res = await getCalendarEventById(timedEventId);
    const event = res.data?.lookup?.calendarEvent;

    expect(event?.googleCalendarUrl).toBeDefined();
    expect(event?.googleCalendarUrl).toContain(
      'calendar.google.com/calendar/render'
    );
    expect(event?.googleCalendarUrl).toContain('action=TEMPLATE');

    const url = new URL(event!.googleCalendarUrl!);
    expect(url.searchParams.get('text')).toContain('URL Timed Event');
  });

  test('should return outlookCalendarUrl for a timed event', async () => {
    const res = await getCalendarEventById(timedEventId);
    const event = res.data?.lookup?.calendarEvent;

    expect(event?.outlookCalendarUrl).toBeDefined();
    expect(event?.outlookCalendarUrl).toContain('outlook');
    expect(event?.outlookCalendarUrl).toContain('calendar');
  });

  test('should return icsDownloadUrl for a timed event', async () => {
    const res = await getCalendarEventById(timedEventId);
    const event = res.data?.lookup?.calendarEvent;

    expect(event?.icsDownloadUrl).toBeDefined();
    // Phoenix serves the ICS at /calendar/event/<id>/ics (the gateway also answers it under /rest).
    expect(event?.icsDownloadUrl).toContain('/calendar/event/');
    expect(event?.icsDownloadUrl).toContain('/ics');
  });

  test('should return calendar URLs for a whole-day event', async () => {
    const res = await getCalendarEventById(wholeDayEventId);
    const event = res.data?.lookup?.calendarEvent;

    expect(event).toBeDefined();
    expect(event?.googleCalendarUrl).toBeDefined();
    expect(event?.outlookCalendarUrl).toBeDefined();
    expect(event?.icsDownloadUrl).toBeDefined();
  });

  // FIXED PHOENIX DEFECT: setEvent accepts `location` (stored as profile.location.city, phoenix post_write.go:130) but the
  // resolver never maps it back: EventContent.location is null and the Google link carries `location=` empty
  // (resolver/posts.go eventContent sets no Location). Sent setEvent(location:"Amsterdam, Netherlands") → read
  // content.location null, google url "...&location=".
  // Seen again 2026-12-08 on develop 78226a9: "expected '' to contain 'Amsterdam'".
  // Filed as alkem-io/server-go#202. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('should contain correct location in Google Calendar URL', async () => {
    const res = await getCalendarEventById(timedEventId);
    const event = res.data?.lookup?.calendarEvent;

    const url = new URL(event!.googleCalendarUrl!);
    const location = url.searchParams.get('location') ?? '';
    expect(location).toContain('Amsterdam');
  });
});

describe('Calendar Events - ICS Download', () => {
  let eventId: string;
  let wholeDayEventId: string;

  beforeAll(async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `ICS Test Event ${uniqueId}`,
      description: 'Description for ICS test with **bold markdown**',
      startDate: '2026-08-10T09:00:00.000Z',
      durationMinutes: 60,
      multipleDays: false,
      wholeDay: false,
      type: CalendarEventType.Event,
      location: {
        city: 'Berlin',
        country: 'Germany',
      },
    });
    const event = res.data?.createEventOnCalendar;
    expect(event?.id).toBeDefined();
    eventId = event!.id;

    const wholeDayRes = await createCalendarEventOnCalendar(calendarId, {
      displayName: `ICS Whole Day ${uniqueId}`,
      description: 'All day ICS event',
      startDate: '2026-08-15T00:00:00.000Z',
      durationMinutes: 1440,
      durationDays: 1,
      multipleDays: false,
      wholeDay: true,
    });
    const wholeDayEvent = wholeDayRes.data?.createEventOnCalendar;
    expect(wholeDayEvent?.id).toBeDefined();
    wholeDayEventId = wholeDayEvent!.id;
  });

  afterAll(async () => {
    if (eventId) await deleteCalendarEvent(eventId);
    if (wholeDayEventId) await deleteCalendarEvent(wholeDayEventId);
  });

  // Phoenix: there are no bearer tokens. A bearer credential is refused (401, nothing served); a request with no
  // credential at all is sent to the login page (EVT-22).
  test('should redirect when accessed with Bearer token (session auth required)', async () => {
    const response = await fetch(`${testConfig.baseUrl}/calendar/event/${eventId}/ics`, {
      headers: { authorization: 'Bearer not-a-session' },
      redirect: 'manual',
    });
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain('BEGIN:VCALENDAR');

    const visitor = await downloadIcsFile(eventId, 'anonymous');
    expect(visitor.status).toBe(302);
    expect(visitor.redirectUrl).toMatch(/^\/login\?returnUrl=/);
  });

  // Un-parked per calendar.md F2: the ICS file is read with the actor's session cookie (EVT-21).
  test('should download ICS file with correct content type', async () => {
    const ics = await downloadIcsFile(eventId, TestUser.SPACE_ADMIN);
    expect(ics.status).toBe(200);
    expect(ics.contentType).toMatch(/^text\/calendar/);
  });

  test('should contain valid ICS structure', async () => {
    const ics = await downloadIcsFile(eventId, TestUser.SPACE_ADMIN);
    const lines = ics.body.split('\r\n');
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('VERSION:2.0');
    expect(lines).toContain('BEGIN:VEVENT');
    expect(lines).toContain('END:VEVENT');
    expect(lines.filter(Boolean).at(-1)).toBe('END:VCALENDAR');
    // RFC 5545 folds lines at 75 octets.
    expect(lines.every(l => Buffer.byteLength(l) <= 75)).toBe(true);
  });

  test('should contain correct event data in ICS', async () => {
    const ics = await downloadIcsFile(eventId, TestUser.SPACE_ADMIN);
    expect(ics.body).toContain(`UID:${eventId}`);
    expect(ics.body).toContain(`SUMMARY:ICS Test Event ${uniqueId}`);
    expect(ics.body).toContain('DTSTART:20260810T090000Z');
    expect(ics.body).toContain('DTEND:20260810T100000Z');
  });

  // FIXED PHOENIX DEFECT: the ICS file has no LOCATION line (phoenix internal/adapter/http/ics.go calendarFile writes UID,
  // DTSTAMP, DTSTART, DTEND, SUMMARY, DESCRIPTION only), and the event location is not served back either (see the
  // Google URL case). EVT-21 requires the location.
  // Seen again 2026-12-08 on develop 78226a9: the file has no LOCATION line.
  // Filed as alkem-io/server-go#202. Fixed by alkem-io/server-go#277 (release 88); seen passing 2026-12-16 on develop efbd39c.
  test('should contain location in ICS', async () => {
    const ics = await downloadIcsFile(eventId, TestUser.SPACE_ADMIN);
    expect(ics.body).toMatch(/LOCATION:.*Berlin/);
  });

  test('should strip markdown from description in ICS', async () => {
    const ics = await downloadIcsFile(eventId, TestUser.SPACE_ADMIN);
    expect(ics.body).toContain('DESCRIPTION:Description for ICS test with bold markdown');
    expect(ics.body).not.toContain('**');
  });

  test('should use VALUE=DATE format for whole-day events', async () => {
    const ics = await downloadIcsFile(wholeDayEventId, TestUser.SPACE_ADMIN);
    // durationMinutes 1440 is a one-day End−Start offset: 15 + 16 Aug, exclusive end 17 Aug (server#6279 contract).
    expect(ics.body).toContain('DTSTART;VALUE=DATE:20260815');
    expect(ics.body).toContain('DTEND;VALUE=DATE:20260817');
  });

  test('should use datetime format for timed events', async () => {
    const ics = await downloadIcsFile(eventId, TestUser.SPACE_ADMIN);
    expect(ics.body).toMatch(/DTSTART:\d{8}T\d{6}Z/);
    expect(ics.body).not.toContain('VALUE=DATE');
  });
});

describe('Calendar Events - Authorization', () => {
  let eventId: string;

  beforeAll(async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `Auth Test Event ${uniqueId}`,
      startDate: '2026-09-01T10:00:00.000Z',
      durationMinutes: 60,
      multipleDays: false,
      wholeDay: false,
    });
    const event = res.data?.createEventOnCalendar;
    expect(event?.id).toBeDefined();
    eventId = event!.id;
  });

  afterAll(async () => {
    if (eventId) await deleteCalendarEvent(eventId);
  });

  test('should allow space admin to create calendar events', async () => {
    const res = await createCalendarEventOnCalendar(
      calendarId,
      {
        displayName: `Admin Event ${uniqueId}`,
        startDate: '2026-09-05T10:00:00.000Z',
        durationMinutes: 30,
        multipleDays: false,
        wholeDay: false,
      },
      TestUser.SPACE_ADMIN
    );
    const event = res.data?.createEventOnCalendar;
    expect(event).toBeDefined();
    expect(event?.id).toBeDefined();

    await deleteCalendarEvent(event!.id);
  });

  test('should not allow non-member to create calendar events', async () => {
    const res = await createCalendarEventOnCalendar(
      calendarId,
      {
        displayName: `Non Member Event ${uniqueId}`,
        startDate: '2026-09-10T10:00:00.000Z',
        durationMinutes: 30,
        multipleDays: false,
        wholeDay: false,
      },
      TestUser.NON_SPACE_MEMBER
    );
    // Phoenix: the space is not visible to a non-member, so the create reads as NOT_FOUND (FC-D36).
    expect(res.error?.errors?.[0]?.code).toBe(PhoenixErrorCode.NOT_FOUND);
  });

  // Superseded by product ruling calendar.md F1 (Product, 2026-11-20): ICS download keeps requiring sign-in
  // (client-web spec 004 US3 scenario 4 not adopted). Phoenix sends a visitor to /login (302, seen 2026-12-08 on
  // develop 78226a9; asserted below). Kept only as the record of the superseded scenario: not a defect, not to be
  // switched on.
  test.skip('should allow unauthenticated ICS download (spec: User Story 3)', async () => {
    const ics = await downloadIcsFile(eventId, 'anonymous');
    expect(ics.status).toBe(200);
  });

  test('should allow authenticated ICS download with session cookie', async () => {
    const member = await downloadIcsFile(eventId, TestUser.SPACE_ADMIN);
    expect(member.status).toBe(200);
    expect(member.body).toContain(`UID:${eventId}`);

    // EVT-22: a visitor is sent to the login page; a signed-in actor without READ is refused (Phoenix answers 404 —
    // legacy redirected to /restricted).
    const visitor = await downloadIcsFile(eventId, 'anonymous');
    expect(visitor.status).toBe(302);
    expect(visitor.redirectUrl).toMatch(/^\/login\?returnUrl=/);
    const outsider = await downloadIcsFile(eventId, TestUser.NON_SPACE_MEMBER);
    expect(outsider.status).toBe(404);
  });
});

describe('Calendar Events - Event Types', () => {
  const eventIds: string[] = [];

  afterAll(async () => {
    for (const id of eventIds) {
      await deleteCalendarEvent(id);
    }
  });

  const eventTypes = [
    CalendarEventType.Event,
    CalendarEventType.Meeting,
    CalendarEventType.Deadline,
    CalendarEventType.Milestone,
    CalendarEventType.Training,
    CalendarEventType.Other,
  ];

  test.each(eventTypes)(
    'should create calendar event with type %s',
    async type => {
      const res = await createCalendarEventOnCalendar(calendarId, {
        displayName: `${type} Event ${uniqueId}`,
        startDate: '2026-10-01T10:00:00.000Z',
        durationMinutes: 60,
        multipleDays: false,
        wholeDay: false,
        type,
      });

      const event = res.data?.createEventOnCalendar;
      expect(event).toBeDefined();
      expect(event?.type).toBe(type);
      eventIds.push(event!.id);
    }
  );
});

describe('Calendar Events - Edge Cases', () => {
  const eventIds: string[] = [];

  afterAll(async () => {
    for (const id of eventIds) {
      await deleteCalendarEvent(id);
    }
  });

  test('should handle event with no description', async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `No Desc Event ${uniqueId}`,
      startDate: '2026-11-01T10:00:00.000Z',
      durationMinutes: 60,
      multipleDays: false,
      wholeDay: false,
    });
    const event = res.data?.createEventOnCalendar;
    expect(event).toBeDefined();
    eventIds.push(event!.id);

    const eventRes = await getCalendarEventById(event!.id);
    expect(
      eventRes.data?.lookup?.calendarEvent?.googleCalendarUrl
    ).toBeDefined();
  });

  test('should handle event with no location', async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `No Location Event ${uniqueId}`,
      description: 'Event without location',
      startDate: '2026-11-05T10:00:00.000Z',
      durationMinutes: 60,
      multipleDays: false,
      wholeDay: false,
    });
    const event = res.data?.createEventOnCalendar;
    expect(event).toBeDefined();
    eventIds.push(event!.id);

    const eventRes = await getCalendarEventById(event!.id);
    expect(
      eventRes.data?.lookup?.calendarEvent?.googleCalendarUrl
    ).toBeDefined();
  });

  test('should handle event with moderately long title', async () => {
    const longTitle = `Event ${'A'.repeat(80)} ${uniqueId}`;
    const longDescription = `Description ${'B'.repeat(500)} end`;

    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: longTitle,
      description: longDescription,
      startDate: '2026-11-10T10:00:00.000Z',
      durationMinutes: 60,
      multipleDays: false,
      wholeDay: false,
    });

    if (res.error) {
      console.error(
        'Long title event creation error:',
        JSON.stringify(res.error, null, 2)
      );
    }

    const event = res.data?.createEventOnCalendar;
    expect(event).toBeDefined();
    eventIds.push(event!.id);

    const eventRes = await getCalendarEventById(event!.id);
    expect(
      eventRes.data?.lookup?.calendarEvent?.googleCalendarUrl
    ).toBeDefined();
  });

  test('should handle event with special characters in description', async () => {
    const res = await createCalendarEventOnCalendar(calendarId, {
      displayName: `Special Chars ${uniqueId}`,
      description: 'Event with commas, semicolons; and special chars',
      startDate: '2026-11-15T10:00:00.000Z',
      durationMinutes: 60,
      multipleDays: false,
      wholeDay: false,
    });
    const event = res.data?.createEventOnCalendar;
    expect(event).toBeDefined();
    eventIds.push(event!.id);

    const eventRes = await getCalendarEventById(event!.id);
    expect(
      eventRes.data?.lookup?.calendarEvent?.googleCalendarUrl
    ).toBeDefined();
  });
});
