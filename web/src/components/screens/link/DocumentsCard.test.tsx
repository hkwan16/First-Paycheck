import { delay, http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BENEFITS_DOC_ID,
  confirmedDocument,
  sampleBenefitsDocument,
  sampleDocument,
} from '@/test/fixtures/documents';
import { SAMPLE_NOW } from '@/test/fixtures/sample';
import { db, emptyDocuments } from '@/test/msw/db';
import { apiUrl } from '@/test/msw/handlers';
import { server } from '@/test/msw/server';
import { renderWithProviders, screen, waitFor, within } from '@/test/render';
import { DocumentsCard } from './DocumentsCard';

const card = () => screen.getByRole('region', { name: 'Documents' });
const rows = () => within(card()).getAllByRole('group', { name: /^(Pay stub|Benefits summary)/ });

describe('DocumentsCard', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(SAMPLE_NOW) }));
  afterEach(() => vi.useRealTimers());

  it('lists documents with pages, upload time and how many numbers were hidden', async () => {
    db.documents = [sampleDocument(), sampleBenefitsDocument];
    renderWithProviders(<DocumentsCard />);
    expect(await within(card()).findByText('2 numbers hidden')).toHaveClass('bg-coral-tint');
    expect(card()).toHaveTextContent('Pay stub');
    expect(card()).toHaveTextContent('1 page · uploaded 2 minutes ago');
    expect(card()).toHaveTextContent('14 pages · uploaded 3 minutes ago');
    expect(within(card()).getByText('No numbers hidden')).toHaveClass('bg-fill');
    expect(within(card()).queryByText(/No documents yet/)).not.toBeInTheDocument();
  });

  it('offers only the types the app can read: a pay stub and a benefits summary', async () => {
    // Issue 310: an offer letter is stored and never read, so the step no longer offers it.
    emptyDocuments();
    renderWithProviders(<DocumentsCard />);
    const select = await within(card()).findByLabelText('Document type');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Pay stub', 'Benefits summary']);
    expect(within(card()).queryByText(/offer letter/i)).not.toBeInTheDocument();
  });

  it('shows the empty state without documents', async () => {
    emptyDocuments();
    renderWithProviders(<DocumentsCard />);
    expect(await screen.findByText(/No documents yet/)).toBeInTheDocument();
  });

  it('shows a loading state, never the empty state, while the list loads (issue 196)', async () => {
    // A cold API (Render waking up) answers after tens of seconds.
    server.use(
      http.get(apiUrl('/docs'), async () => {
        await delay('infinite');
      }),
    );
    renderWithProviders(<DocumentsCard />);
    const loading = await within(card()).findByText('Loading your documents');
    expect(loading.closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true');
    expect(within(card()).queryByText(/No documents yet/)).not.toBeInTheDocument();
  });

  it('badges only the copy that counts as Confirmed (issue 199)', async () => {
    const confirmed = {
      status: 'confirmed' as const,
      confirmed_at: SAMPLE_NOW,
      deleted_at: SAMPLE_NOW,
    };
    db.documents = [
      sampleDocument({ id: 'newer', ...confirmed }),
      sampleDocument({ id: 'older', ...confirmed, superseded: true }),
    ];
    const { user } = renderWithProviders(<DocumentsCard />);
    await within(card()).findAllByRole('group', { name: /^Pay stub/ });
    // The earlier copy is folded under one control until asked for (spec 005 rule 22k).
    await user.click(within(card()).getByRole('button', { name: 'Show 1 earlier copy' }));
    const [newer, older] = rows();
    expect(within(newer!).getByText('Confirmed')).toBeInTheDocument();
    expect(within(older!).queryByText('Confirmed')).not.toBeInTheDocument();
    expect(within(older!).getByText('Replaced by a newer copy')).toBeInTheDocument();
    expect(older).toHaveTextContent('You confirmed this paycheck again, so the newer copy counts.');
    // Nothing is left to do with it, so it offers no Replace.
    expect(within(older!).queryByRole('button', { name: 'Replace pay stub' })).toBeNull();
    expect(within(newer!).getByRole('button', { name: 'Replace pay stub' })).toBeInTheDocument();
  });

  it('names a confirmed document by what was confirmed and links to its values (issue 243)', async () => {
    db.documents = [
      confirmedDocument({ id: 'acme' }),
      confirmedDocument({
        id: 'birch',
        employer_name: 'Birch Lane Clinic',
        pay_date: '2026-09-25',
      }),
      confirmedDocument({
        ...sampleBenefitsDocument,
        status: 'confirmed',
        employer_name: null,
        pay_date: null,
        plan_names: ['Bronze HSA', 'Gold PPO', 'Saver HDHP'],
      }),
    ];
    renderWithProviders(<DocumentsCard />);
    const acme = await within(card()).findByRole('group', {
      name: 'Pay stub · Acme Corp, paid Oct 15, 2026',
    });
    const birch = within(card()).getByRole('group', {
      name: 'Pay stub · Birch Lane Clinic, paid Sep 25, 2026',
    });
    const benefits = within(card()).getByRole('group', {
      name: 'Benefits summary · Bronze HSA, Gold PPO and Saver HDHP',
    });
    expect(within(acme).getByRole('link', { name: 'View pay stub' })).toHaveAttribute(
      'href',
      '/setup/confirm/acme',
    );
    expect(within(birch).getByRole('link', { name: 'View pay stub' })).toHaveAttribute(
      'href',
      '/setup/confirm/birch',
    );
    expect(within(benefits).getByRole('link', { name: 'View benefits summary' })).toHaveAttribute(
      'href',
      `/setup/confirm/${BENEFITS_DOC_ID}`,
    );
  });

  it('keeps a document nothing was confirmed from named by its type, with no View', async () => {
    db.documents = [sampleDocument()];
    renderWithProviders(<DocumentsCard />);
    const row = await within(card()).findByRole('group', { name: 'Pay stub' });
    expect(within(row).queryByRole('link', { name: /^View/ })).toBeNull();
  });

  it('puts the upload control above the list, so a new upload lands below it (issue 208)', async () => {
    db.documents = [sampleDocument(), sampleBenefitsDocument];
    renderWithProviders(<DocumentsCard />);
    await within(card()).findAllByRole('group', { name: /^Pay stub/ });
    const upload = within(card()).getByLabelText(/^Add another document/);
    const [first] = rows();
    expect(upload.compareDocumentPosition(first!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  const failedUpload = () =>
    sampleDocument({
      id: 'broken',
      status: 'failed',
      status_reason: 'unreadable_file',
      page_count: null,
      redaction_count: 0,
    });

  it('removes a failed upload without asking, and says so where the row was (issue 264)', async () => {
    db.documents = [failedUpload(), sampleBenefitsDocument];
    const deletes: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'DELETE') deletes.push(new URL(request.url).pathname);
    });
    const { user } = renderWithProviders(<DocumentsCard />);
    const row = await within(card()).findByRole('group', { name: 'Pay stub' });
    expect(within(row).getByText('Failed')).toBeInTheDocument();
    expect(row).toHaveTextContent('This file could not be opened.');

    await user.click(within(row).getByRole('button', { name: 'Remove failed pay stub' }));

    await waitFor(() =>
      expect(within(card()).queryByRole('group', { name: 'Pay stub' })).not.toBeInTheDocument(),
    );
    expect(deletes).toEqual(['/docs/broken']);
    const done = within(card()).getByRole('status');
    expect(done).toHaveTextContent('Removed the failed pay stub.');
    expect(done).toHaveFocus();
    // The other row is untouched and nothing was asked first.
    expect(within(card()).getByRole('group', { name: /^Benefits summary/ })).toBeInTheDocument();
    expect(within(card()).queryByRole('button', { name: /^Yes/ })).toBeNull();
    server.events.removeAllListeners();
  });

  it('folds earlier copies under one control, where each can be viewed or removed (issue 264)', async () => {
    db.documents = [
      confirmedDocument({ id: 'newer' }),
      confirmedDocument({ id: 'older', superseded: true }),
      confirmedDocument({ id: 'oldest', superseded: true }),
    ];
    const { user } = renderWithProviders(<DocumentsCard />);
    await within(card()).findByRole('group', { name: 'Pay stub · Acme Corp, paid Oct 15, 2026' });
    expect(rows()).toHaveLength(1);
    expect(within(card()).queryByText('Replaced by a newer copy')).toBeNull();

    const toggle = within(card()).getByRole('button', { name: 'Show 2 earlier copies' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAccessibleName('Hide 2 earlier copies');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(rows()).toHaveLength(3);
    const folded = document.getElementById(toggle.getAttribute('aria-controls')!);
    expect(folded).not.toBeNull();
    expect(within(folded!).getAllByRole('group', { name: /^Pay stub/ })).toHaveLength(2);
    const copies = within(card()).getAllByText('Replaced by a newer copy');
    expect(copies).toHaveLength(2);
    const [, older] = rows();
    expect(within(older!).getByRole('link', { name: 'View pay stub' })).toHaveAttribute(
      'href',
      '/setup/confirm/older',
    );

    await user.click(
      within(older!).getByRole('button', {
        name: 'Remove earlier copy of pay stub: Acme Corp, paid Oct 15, 2026',
      }),
    );
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(within(card()).getByRole('status')).toHaveTextContent(
      'Removed an earlier copy of your pay stub (Acme Corp, paid Oct 15, 2026). The newer copy still counts.',
    );
    expect(within(card()).getByRole('button', { name: 'Hide 1 earlier copy' })).toBeInTheDocument();
    // The copy that counts offers no Remove; the one still folded does.
    const [newer] = rows();
    expect(within(newer!).queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('says why a remove was refused and keeps the row', async () => {
    db.documents = [failedUpload()];
    server.use(
      http.delete(apiUrl('/docs/:id'), () =>
        HttpResponse.json(
          {
            error: {
              code: 'document_in_progress',
              message: 'This document is still being read or reviewed.',
            },
          },
          { status: 409 },
        ),
      ),
    );
    const { user } = renderWithProviders(<DocumentsCard />);
    const row = await within(card()).findByRole('group', { name: 'Pay stub' });
    await user.click(within(row).getByRole('button', { name: 'Remove failed pay stub' }));
    const alert = await within(card()).findByRole('alert');
    expect(alert).toHaveTextContent(
      'Could not remove the pay stub. This document is still being read or reviewed.',
    );
    expect(within(card()).getByRole('group', { name: 'Pay stub' })).toBeInTheDocument();
  });
});
