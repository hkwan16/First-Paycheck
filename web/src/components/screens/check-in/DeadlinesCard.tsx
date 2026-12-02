'use client';

import { Card } from '@/components/ui/Card';
import { CardErrorNotice } from '@/components/ui/CardErrorNotice';
import { ListRows } from '@/components/ui/ListRows';
import { Skeleton } from '@/components/ui/Skeleton';
import { useCalendar } from '@/lib/api/hooks';
import type { CalendarEvent } from '@/lib/api/types';
import { calendarParts, formatDate } from '@/lib/dates';
import { checkInWindow } from './checkin-format';

/** The open dates, soonest first, each with its day and when it is or was due. */
function DateList({ events, label }: { events: CalendarEvent[]; label: string }) {
  return (
    <ListRows as="ul" aria-label={label}>
      {events.map((event) => {
        const { month, day } = calendarParts(event.due_at);
        return (
          <li key={event.id} className="flex items-center gap-3.5">
            <span
              aria-hidden="true"
              className="flex w-11 flex-none flex-col items-center rounded-control bg-tile py-1 leading-tight"
            >
              <span className="text-micro font-semibold text-ink-3 uppercase">{month}</span>
              <span className="font-bold tabular-nums">{day}</span>
            </span>
            <div className="min-w-0">
              <div className="font-semibold">{event.title}</div>
              <div className="text-tiny text-ink-3">
                {event.overdue ? 'Was due' : 'Due'} {formatDate(event.due_at)}
              </div>
            </div>
          </li>
        );
      })}
    </ListRows>
  );
}

/**
 * The open calendar dates due by the end of the month after the check-in's
 * (`GET /calendar?to=`, read once), in two cards: "Overdue" for the dates
 * that passed with nothing done, which the API marks `overdue` (spec 015
 * rule 24), and "Coming up" for the dates still ahead. Before issue 260 the
 * overdue dates led the Coming up list with a badge (spec 015 rule 27). A
 * read that fails says so under Coming up with Try again, which reads the
 * dates again (issue 281).
 */
export function DeadlinesCard({ period }: { period: string }) {
  const dates = checkInWindow(period);
  const calendar = useCalendar(dates);
  const events = calendar.data;
  const overdue = events?.filter((event) => event.overdue) ?? [];
  const ahead = events?.filter((event) => !event.overdue) ?? [];

  let body;
  if (calendar.isError) {
    body = (
      <CardErrorNotice
        compact
        error={calendar.error}
        fallback="Could not load your dates."
        onRetry={() => void calendar.refetch()}
        retrying={calendar.isFetching}
      />
    );
  } else if (!events) {
    body = (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">Loading your dates</span>
        <Skeleton block className="h-6 w-2/3" />
        <Skeleton block className="h-6 w-1/2" />
      </div>
    );
  } else if (ahead.length === 0) {
    body = (
      <p className="m-0 text-small text-ink-3">
        Nothing {overdue.length > 0 ? 'else ' : ''}is due by {formatDate(dates.to)}.
      </p>
    );
  } else {
    body = <DateList events={ahead} label="Upcoming dates" />;
  }

  return (
    <>
      {overdue.length > 0 && (
        <Card aria-labelledby="overdue-title" gap={14}>
          <h2 id="overdue-title" className="m-0">
            Overdue
          </h2>
          <p className="m-0 text-small text-ink-3">
            These dates passed with nothing marked done. Mark each finding done once you have done
            it.
          </p>
          <DateList events={overdue} label="Overdue dates" />
        </Card>
      )}
      <Card aria-labelledby="deadlines-title" gap={14}>
        <h2 id="deadlines-title" className="m-0">
          Coming up
        </h2>
        {body}
      </Card>
    </>
  );
}
