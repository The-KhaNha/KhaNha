import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { RegisterPage } from './Register';

describe('RegisterPage', () => {
  it('focuses the first invalid field when the form is refused here', () => {
    render(
      <MemoryRouter>
        <RegisterPage />
      </MemoryRouter>,
    );
    const submit = screen.getByRole('button', { name: 'Create account' });
    fireEvent.click(submit);
    expect(screen.getByLabelText('Name')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Asha' } });
    fireEvent.click(submit);
    expect(screen.getByLabelText('Email')).toHaveFocus();
  });
});
