'use client';

import Link from 'next/link';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { CardErrorNotice } from '@/components/ui/CardErrorNotice';
import { Money } from '@/components/ui/Money';
import { RefreshFailedNotice } from '@/components/ui/RefreshFailedNotice';
import { Skeleton } from '@/components/ui/Skeleton';
import { ACCOUNT_KIND_LABELS, maskLabel } from '@/lib/accounts';
import { useHoldings, useNetWorth } from '@/lib/api/hooks';
import type { AccountBalance, AccountRole, NetWorth } from '@/lib/api/types';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { HoldingsTable } from './HoldingsTable';
import { netWorthChartData } from './net-worth-chart';
import { NetWorthChart } from './NetWorthChart';

/** How many calendar months the series covers, ending with this one. */
export const NET_WORTH_MONTHS = 12;

const ROLE_LABELS: Record<AccountRole, string> = {
  spending: 'Spending',
  emergency_fund: 'Emergency fund',
  retirement: 'Retirement',
};

function accountNote(account: AccountBalance): string {
  const what = account.role ? ROLE_LABELS[account.role] : ACCOUNT_KIND_LABELS[account.kind];
  return account.side === 'liability' ? `${what} · owed` : what;
}

function MonthlyTable({ netWorth }: { netWorth: NetWorth }) {
  const rows = netWorthChartData(netWorth.series);
  return (
    <details className="text-small">
      <summary className="cursor-pointer text-ink-2">Monthly figures</summary>
      <table
        aria-label="Net worth by month"
        className="mt-2 w-full border-collapse text-small tabular-nums"
      >
        <thead>
          <tr className="text-tiny font-semibold text-ink-3">
            <th scope="col" className="pb-1 text-left font-semibold">
              Month
            </th>
            <th scope="col" className="pb-1 pl-3 text-right font-semibold">
              What you have
            </th>
            <th scope="col" className="pb-1 pl-3 text-right font-semibold">
              What you owe
            </th>
            <th scope="col" className="pb-1 pl-3 text-right font-semibold">
              Net worth
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.month} className="border-t border-line">
              <th scope="row" className="py-1.5 text-left font-normal">
                {row.name}
              </th>
              <td className="py-1.5 pl-3 text-right">
                <Money cents={row.assets} />
              </td>
              <td className="py-1.5 pl-3 text-right">
                <Money cents={row.liabilities} />
              </td>
              <td className="py-1.5 pl-3 text-right font-semibold">
                <Money cents={row.netWorth} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** The newest holdings; a read that fails once they are on screen keeps them (issue 325). */
function Holdings() {
  const holdings = useHoldings();
  const data = holdings.data;
  let body;
  if (!data) {
    body = holdings.isError ? (
      <CardErrorNotice
        compact
        error={holdings.error}
        fallback="Could not load your investments."
        onRetry={() => void holdings.refetch()}
        retrying={holdings.isFetching}
      />
    ) : (
      <div aria-busy="true">
        <span className="sr-only">Loading your investments</span>
        <Skeleton block className="h-6 w-full" />
      </div>
    );
  } else if (data.accounts.length === 0) {
    body = (
      <p className="m-0 text-small text-ink-3">
        No investments yet. They show here once you link an investment or retirement account.
      </p>
    );
  } else {
    body = <HoldingsTable holdings={data} />;
  }
  return (
    <section
      aria-labelledby="holdings-title"
      className="flex flex-col gap-2 rounded-control bg-tile px-3.5 py-3"
    >
      <h3 id="holdings-title" className="m-0 text-small font-semibold">
        Investments
      </h3>
      {data && holdings.isError && (
        <RefreshFailedNotice
          error={holdings.error}
          onRetry={() => void holdings.refetch()}
          retrying={holdings.isFetching}
        />
      )}
      {body}
    </section>
  );
}

/**
 * Net worth (spec 015 rule 20), from docs/mockup/CheckIn.dc.html's card:
 * the figure, assets and liabilities, the change over the series, the
 * monthly chart and its table, each account's balance, and the newest
 * investment holdings. Every amount is `GET /net-worth`'s or
 * `GET /holdings`'s, formatted. A read that fails once the figures are on
 * screen (a sync or a time zone change reads them again) keeps them, with a
 * notice that it could not refresh (issue 325); only a first read that fails
 * shows the error in their place, with Try again, which reads it again
 * (issue 281).
 */
export function NetWorthCard({ className }: { className?: string }) {
  const netWorth = useNetWorth(NET_WORTH_MONTHS);
  const data = netWorth.data;

  let body;
  if (!data) {
    body = netWorth.isError ? (
      <CardErrorNotice
        compact
        error={netWorth.error}
        fallback="Could not load your net worth."
        onRetry={() => void netWorth.refetch()}
        retrying={netWorth.isFetching}
      />
    ) : (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">Loading your net worth</span>
        <Skeleton className="h-8 w-40" />
        <Skeleton block className="h-40 w-full" />
      </div>
    );
  } else if (data.as_of === null) {
    body = (
      <p className="m-0 text-small text-ink-3">
        No balances yet. Your net worth shows here once a linked account reports one.{' '}
        <Link href="/setup/link">Link an account</Link>
      </p>
    );
  } else {
    body = (
      <>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div>
            <div className="text-display font-bold">{formatMoney(data.net_worth_cents)}</div>
            <div className="text-tiny text-ink-3">As of {formatDate(data.as_of)}</div>
          </div>
          <dl className="m-0 flex gap-4 text-small">
            <div>
              <dt className="text-tiny text-ink-3">What you have</dt>
              <dd className="m-0 font-semibold">
                <Money cents={data.assets_cents} />
              </dd>
            </div>
            <div>
              <dt className="text-tiny text-ink-3">What you owe</dt>
              <dd className="m-0 font-semibold">
                <Money cents={data.liabilities_cents} />
              </dd>
            </div>
          </dl>
        </div>
        {data.series.length > 0 && <NetWorthChart series={data.series} />}
        {data.series.length > 0 && <MonthlyTable netWorth={data} />}
        <ul aria-label="Accounts" className="m-0 flex list-none flex-col p-0">
          {data.accounts.map((account) => (
            <li
              key={account.account_id}
              className="flex justify-between gap-3 border-t border-line py-2.5 text-control first:border-t-0 first:pt-0"
            >
              <span className="min-w-0">
                <span>{account.name}</span>
                {account.mask && (
                  <span className="ml-1.5 text-ink-3 tabular-nums">{maskLabel(account.mask)}</span>
                )}
                <span className="block text-tiny text-ink-3">{accountNote(account)}</span>
              </span>
              <Money cents={account.balance_cents} />
            </li>
          ))}
        </ul>
        <Holdings />
      </>
    );
  }

  const first = data?.series[0];
  return (
    <Card aria-labelledby="nw-title" gap={14} className={className}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="nw-title" className="m-0">
            Net worth
          </h2>
          <p className="m-0 text-tiny text-ink-3">
            What you have in your accounts minus what you owe.
          </p>
        </div>
        {data && first && data.change_cents !== null && (
          <Badge>
            <span className="tabular-nums">
              {formatMoney(data.change_cents, { signed: true })} since{' '}
              {formatDate(first.month, 'month-year')}
            </span>
          </Badge>
        )}
      </div>
      {data && netWorth.isError && (
        <RefreshFailedNotice
          error={netWorth.error}
          onRetry={() => void netWorth.refetch()}
          retrying={netWorth.isFetching}
        />
      )}
      {body}
    </Card>
  );
}
