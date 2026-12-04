import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '../src/i18n/index.tsx';
import { ActionStateBadge, Field, MeetingStatusBadge } from '../src/components/ui.tsx';

describe('status indicators', () => {
  it('show text, not only colour', () => {
    render(
      <I18nProvider locale="en">
        <ActionStateBadge state="overdue" />
        <MeetingStatusBadge status="held" archived />
      </I18nProvider>,
    );
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByText('Held')).toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();
  });

  it('are translated to Finnish', () => {
    render(
      <I18nProvider locale="fi">
        <ActionStateBadge state="in_progress" />
      </I18nProvider>,
    );
    expect(screen.getByText('Työn alla')).toBeInTheDocument();
  });
});

describe('Field', () => {
  it('links the label, hint and error to the control', () => {
    render(
      <I18nProvider locale="en">
        <Field label="Title" hint="Short and clear" error="Required">
          {(p) => <input {...p} />}
        </Field>
      </I18nProvider>,
    );
    const input = screen.getByLabelText('Title');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Short and clear Required');
  });
});
