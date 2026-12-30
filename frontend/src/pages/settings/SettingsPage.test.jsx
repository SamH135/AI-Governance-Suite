import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import App from '../../App';

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, loading: false, user: {} })
}));
vi.mock('../../components/layout/MainLayout', async () => ({
  default: (await import('react-router-dom')).Outlet
}));

const BackButton = () => {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Back</button>;
};

describe('Settings routing', () => {
  it('browser Back restores the previous settings tab', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/settings/security']}>
        <BackButton />
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText('Password & Authentication')).toBeTruthy();

    await user.click(screen.getByRole('link', { name: 'Profile' }));
    expect(await screen.findByText('Profile Information')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Password & Authentication')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Security' }).getAttribute('aria-current')).toBe('page');
  });
});
