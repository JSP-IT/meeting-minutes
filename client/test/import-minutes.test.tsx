import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { editor, mockFetch, renderWithProviders, viewer } from './helpers.tsx';

const preview = {
  draft: {
    title: 'Production meeting',
    date: '2027-01-14' as string | null,
    summary: 'The new packing line was taken into use.',
    participants: ['Aino Example', 'Mikko Example', 'constructor'],
    topics: [{ title: 'New <b>packing</b> line', notes: 'It handled 1,200 parcels.' }, { title: 'Coffee', notes: '' }],
    decisions: ['The evening shift is decided next week.'],
    actions: [{ title: 'Ask for the order numbers', assignee: 'Mikko Example', dueOn: '2027-01-20' }, { title: 'Call the service', assignee: '', dueOn: null }],
  },
  imported: null as { id: number; title: string; meetingDate: string } | null,
};
const people = [
  { id: 2, name: 'Mikko Example', email: 'mikko@example.com' },
  { id: 5, name: 'Aino Example', email: 'aino.1@example.com' },
  { id: 6, name: 'Aino Example', email: 'aino.2@example.com' },
];
const FILE = { format: 'business-suite/meeting-minutes-draft', version: 1 };
const file = (content = JSON.stringify(FILE)) => new File([content], 'minutes.json', { type: 'application/json' });

type Answer = { status?: number; body: unknown };
function open(answers: Record<string, Answer | (() => Answer)>, locale: 'en' | 'fi' = 'en', user = editor) {
  const calls = mockFetch((url) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: { ...user, locale }, organizationName: '' } };
    if (url === '/api/users/directory') return { body: people };
    if (url.startsWith('/api/meetings?')) return { body: { items: [], total: 0 } };
    const answer = answers[url];
    return typeof answer === 'function' ? answer() : answer;
  });
  renderWithProviders(<AppRoutes />, { path: '/meetings/import', locale });
  return (path: string) => calls.filter((c) => c.url === path).map((c) => JSON.parse(String(c.init.body)) as unknown);
}
const PREVIEW = '/api/minutes-draft/preview';
const IMPORT = '/api/minutes-draft/import';

describe('importing draft minutes', () => {
  it('shows the draft, and makes the corrected meeting only after the confirmation', async () => {
    const sent = open({ [PREVIEW]: { body: preview }, [IMPORT]: { status: 201, body: { id: 12 } } });
    await userEvent.upload(await screen.findByLabelText('Draft file'), file());
    expect(await screen.findByDisplayValue('Production meeting')).toBeInTheDocument();
    expect(sent(PREVIEW)).toEqual([{ file: FILE, lang: 'en' }]);
    // The texts of the file are texts.
    expect(screen.getByDisplayValue('New <b>packing</b> line')).toBeInTheDocument();

    // Leave out a topic, a participant and an action item, and correct the others.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Topic 2' }));
    expect(screen.getByText('Coffee')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Action item 2' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Participant 3' }));
    const decision = screen.getByLabelText('Decision');
    await userEvent.clear(decision);
    await userEvent.type(decision, 'No evening shift.');
    expect(screen.getByText('A planned meeting is made. Topics: 1, decisions: 1, action items: 1, participants: 2, names connected to people of the app: 0.')).toBeInTheDocument();
    expect(sent(IMPORT)).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Create the meeting' }));
    expect(await screen.findByText('This item was not found. It may have been deleted.')).toBeInTheDocument(); // the page of meeting 12
    expect(sent(IMPORT)).toEqual([
      {
        file: FILE,
        lang: 'en',
        meeting: {
          title: 'Production meeting',
          meetingDate: '2027-01-14',
          summary: 'The new packing line was taken into use.',
          // Nobody is connected without the person's choice, although the names are in the app.
          participants: [{ name: 'Aino Example', userId: null }, { name: 'Mikko Example', userId: null }],
          topics: [{ title: 'New <b>packing</b> line', notes: 'It handled 1,200 parcels.' }],
          decisions: [{ text: 'No evening shift.' }],
          actions: [{ title: 'Ask for the order numbers', assigneeName: 'Mikko Example', assigneeUserId: null, dueDate: '2027-01-20' }],
        },
      },
    ]);
  });

  it('proposes a person with exactly the same name, and connects by the person’s own choice', async () => {
    const sent = open({ [PREVIEW]: { body: preview }, [IMPORT]: { status: 201, body: { id: 12 } } });
    await userEvent.upload(await screen.findByLabelText('Draft file'), file());
    const card = within(await screen.findByRole('region', { name: 'People of the app' }));
    const mikko = card.getByRole('combobox', { name: 'Mikko Example' });
    expect(mikko).toHaveValue('');
    expect(mikko).toHaveAccessibleDescription(/^Exactly the same name: Mikko Example, mikko@example.com/);
    // Two people have this name, so neither is proposed.
    expect(card.getByRole('combobox', { name: 'Aino Example' })).not.toHaveAccessibleDescription();
    expect(card.getAllByRole('button')).toHaveLength(1);

    await userEvent.click(card.getByRole('button', { name: 'Connect to Mikko Example' }));
    expect(mikko).toHaveValue('2');
    await userEvent.selectOptions(card.getByRole('combobox', { name: 'Aino Example' }), '6');
    expect(screen.getByText(/names connected to people of the app: 2\.$/)).toBeInTheDocument();
    // Another name is another person: the connection does not follow.
    await userEvent.type(screen.getByLabelText(/Responsible person’s name/, { selector: '[value="Mikko Example"]' }), ' Jr');
    expect(card.getByRole('combobox', { name: 'Mikko Example Jr' })).toHaveValue('');

    await userEvent.click(screen.getByRole('button', { name: 'Create the meeting' }));
    expect(sent(IMPORT)).toMatchObject([
      {
        meeting: {
          participants: [{ name: 'Aino Example', userId: 6 }, { name: 'Mikko Example', userId: 2 }, { name: 'constructor', userId: null }],
          actions: [{ assigneeName: 'Mikko Example Jr', assigneeUserId: null }, { assigneeName: '', assigneeUserId: null, dueDate: null }],
        },
      },
    ]);
  });

  it('asks for the day when the file does not tell it, and for something to import', async () => {
    const sent = open({ [PREVIEW]: { body: { ...preview, draft: { ...preview.draft, date: null, topics: [], actions: [] } } }, [IMPORT]: { status: 201, body: { id: 12 } } }, 'fi');
    await userEvent.upload(await screen.findByLabelText('Luonnostiedosto'), file());
    const date = await screen.findByLabelText('Päivämäärä');
    expect(date).toHaveAccessibleDescription('Tiedostossa ei ole kokouksen päivää. Valitse se.');
    const create = screen.getByRole('button', { name: 'Luo kokous' });
    expect(create).toBeDisabled();
    expect(screen.getByText('Valitse ensin kokouksen päivä.')).toBeInTheDocument();
    await userEvent.type(date, '2027-01-13');
    expect(create).toBeEnabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Päätös 1' }));
    expect(create).toBeDisabled();
    expect(screen.getByText('Valitse vähintään yksi asiakohta, päätös tai toimenpide.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Päätös 1' }));
    await userEvent.click(create);
    expect(sent(IMPORT)).toMatchObject([{ lang: 'fi', meeting: { meetingDate: '2027-01-13' } }]);
  });

  it('shows the meeting of a draft that has been imported, also when somebody was faster', async () => {
    let imported: typeof preview.imported = null;
    open({
      [PREVIEW]: () => ({ body: { ...preview, imported } }),
      [IMPORT]: () => {
        imported = { id: 5, title: 'Production week 2', meetingDate: '2027-01-14' };
        return { status: 409, body: { error: 'already_imported', message: 'x' } };
      },
    });
    await userEvent.upload(await screen.findByLabelText('Draft file'), file());
    await userEvent.click(await screen.findByRole('button', { name: 'Create the meeting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Somebody imported the same draft in the meantime.');
    const card = within(screen.getByRole('region', { name: 'Imported earlier' }));
    expect(card.getByRole('link', { name: 'Production week 2' })).toHaveAttribute('href', '/meetings/5');
    expect(screen.queryByRole('button', { name: 'Create the meeting' })).toBeNull();

    await userEvent.upload(screen.getByLabelText('Draft file'), file());
    expect(await screen.findByRole('link', { name: 'Production week 2' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says what is wrong with a file and with a field, and sends nothing that cannot be a draft', async () => {
    let answer: Answer = { status: 400, body: { error: 'unsupported_version', message: 'x' } };
    const sent = open({
      [PREVIEW]: () => answer,
      [IMPORT]: { status: 400, body: { error: 'validation', message: 'x', issues: [{ path: 'meeting.topics.0.title', message: 'Required' }] } },
    });
    const input = await screen.findByLabelText('Draft file');
    await userEvent.upload(input, file('Production meeting'));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file could not be read.');
    await userEvent.upload(input, file('"' + 'x'.repeat(1024 * 1024) + '"'));
    expect(await screen.findByText('The file is larger than 1 MB.')).toBeInTheDocument();
    expect(sent(PREVIEW)).toEqual([]);
    await userEvent.upload(input, file());
    expect(await screen.findByText(/newer version of AI Workflow Toolkit/)).toBeInTheDocument();
    answer = { status: 400, body: { error: 'invalid_draft', message: 'Topic 1: the title is missing.' } };
    await userEvent.upload(input, file());
    expect(await screen.findByText(/nothing was read from it\. Topic 1: the title is missing\./)).toBeInTheDocument();

    // The first topic is left out, so the problem belongs to the second one.
    answer = { body: preview };
    await userEvent.upload(input, file());
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Topic 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create the meeting' }));
    expect(await screen.findByDisplayValue('Coffee')).toHaveAccessibleDescription('Required');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByDisplayValue('Coffee')).toBeNull();
  });

  it('is offered to those who may make meetings', async () => {
    open({}, 'en', viewer);
    expect(await screen.findByRole('heading', { name: 'Meetings' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Draft file')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Import a draft' })).toBeNull();
  });
});
