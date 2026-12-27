import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminBrand } from '../../types/api';

const svc = vi.hoisted(() => ({
  fetchAdminBrands: vi.fn(),
  createBrand: vi.fn(),
  createOwnerInvite: vi.fn(),
  revokeOwnerInvite: vi.fn(),
  archiveAdminBrand: vi.fn(),
}));
vi.mock('../../services/admin', () => svc);
// The three production hosts, empty (one origin) unless a test sets them.
const env = vi.hoisted(() => ({
  hosts: {} as { customer?: string; staff?: string; admin?: string },
}));
vi.mock('../../lib/runtimeEnv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/runtimeEnv')>();
  return {
    ...actual,
    runtimeEnv: {
      ...actual.runtimeEnv,
      get hosts() {
        return env.hosts;
      },
    },
  };
});
const { Restaurants } = await import('./Restaurants');
const { ApiError } = await import('../../services/api');

const brand = (over: Partial<AdminBrand>): AdminBrand => ({
  id: 'b1',
  name: 'Chai Point',
  slug: 'chai-point',
  createdAt: '2026-11-01T00:00:00Z',
  status: 'ACTIVE',
  branchCount: 2,
  owner: null,
  invite: null,
  ...over,
});
const invite = { id: 'i1', email: 'o@x.test', expiresAt: '2099-12-01T00:00:00Z', createdAt: '' };
const url = (token: string) => `${window.location.origin}/join/owner#${token}`;

const openForm = async () =>
  fireEvent.click(await screen.findByRole('button', { name: 'New restaurant' }));

function fill(name: string, email: string) {
  fireEvent.change(screen.getByLabelText('Restaurant name'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Owner email'), { target: { value: email } });
}

beforeEach(() => {
  env.hosts = {};
  vi.resetAllMocks();
  svc.fetchAdminBrands.mockResolvedValue([]);
});

describe('Restaurants', () => {
  it('offers Archive on a chain with no owner only, and sends its typed name with the reason', async () => {
    const owned = brand({
      id: 'b2',
      name: 'Owned Cafe',
      owner: { id: 'o', name: 'Asha', email: 'a@x.test' },
    });
    const gone = brand({ id: 'b3', name: 'Gone Cafe', status: 'ARCHIVED' });
    svc.fetchAdminBrands.mockResolvedValue([brand({}), owned, gone]);
    svc.archiveAdminBrand.mockResolvedValue({ ...brand({}), status: 'ARCHIVED' });
    render(<Restaurants />);
    const archive = await screen.findByRole('button', { name: 'Archive Chai Point' });
    expect(screen.queryByRole('button', { name: 'Archive Owned Cafe' })).toBeNull();
    // An archived chain is read-only: no invite to send, nothing to archive again.
    expect(screen.queryByRole('button', { name: 'Archive Gone Cafe' })).toBeNull();
    expect(screen.getByText('Archived')).toBeInTheDocument();

    fireEvent.click(archive);
    const confirm = screen.getByRole('button', { name: 'Archive' });
    fireEvent.change(screen.getByLabelText('Type Chai Point to confirm'), {
      target: { value: 'chai point' },
    });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: ' Never opened ' } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(svc.archiveAdminBrand).toHaveBeenCalledWith('b1', {
        confirmName: 'Chai Point',
        reason: 'Never opened',
      }),
    );
    await waitFor(() => expect(svc.fetchAdminBrands).toHaveBeenCalledTimes(2));
  });

  it("shows the server's refusal of an archive", async () => {
    svc.fetchAdminBrands.mockResolvedValue([brand({})]);
    svc.archiveAdminBrand.mockRejectedValue(
      new ApiError(409, 'INVALID_STATUS_TRANSITION', 'Delete every branch of this chain first.'),
    );
    render(<Restaurants />);
    fireEvent.click(await screen.findByRole('button', { name: 'Archive Chai Point' }));
    fireEvent.change(screen.getByLabelText('Type Chai Point to confirm'), {
      target: { value: 'Chai Point' },
    });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Never opened' } });
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Delete every branch of this chain first.',
    );
  });

  it('shows loading, then the empty state', async () => {
    render(<Restaurants />);
    expect(screen.getByLabelText('Loading restaurants')).toBeInTheDocument();
    expect(await screen.findByText('No restaurants yet')).toBeInTheDocument();
  });

  it('shows an error with a retry that reloads', async () => {
    svc.fetchAdminBrands.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Boom'));
    render(<Restaurants />);
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText('No restaurants yet')).toBeInTheDocument();
    expect(svc.fetchAdminBrands).toHaveBeenCalledTimes(2);
  });

  it('lists each state of a brand', async () => {
    svc.fetchAdminBrands.mockResolvedValue([
      brand({ id: 'a', name: 'Owned', owner: { id: 'u', name: 'Olive', email: 'olive@x.test' } }),
      brand({ id: 'b', name: 'Invited', invite }),
      brand({ id: 'c', name: 'Bare', branchCount: 1 }),
    ]);
    render(<Restaurants />);
    expect(await screen.findByText(/Olive \(olive@x.test\)/)).toBeInTheDocument();
    expect(screen.getByText(/Invite open for o@x.test, expires/)).toBeInTheDocument();
    expect(screen.getByText('No owner')).toBeInTheDocument();
    expect(screen.getByText('1 branch')).toBeInTheDocument();
  });

  it('says an invite past its time has expired', async () => {
    svc.fetchAdminBrands.mockResolvedValue([
      brand({ id: 'b', invite: { ...invite, expiresAt: '2000-01-01T00:00:00Z' } }),
    ]);
    render(<Restaurants />);
    expect(await screen.findByText(/Invite for o@x.test, expired/)).toBeInTheDocument();
  });

  it('creates a brand, shows the owner link once and reloads', async () => {
    svc.createBrand.mockResolvedValue(brand({}));
    svc.createOwnerInvite.mockResolvedValue({ invite, token: 'tok123' });
    render(<Restaurants />);
    await screen.findByText('No restaurants yet');
    await openForm();
    fill('Chai Point', 'o@x.test');
    fireEvent.click(screen.getByRole('button', { name: 'Create and get link' }));
    expect(await screen.findByText(url('tok123'))).toBeInTheDocument();
    expect(svc.createBrand).toHaveBeenCalledWith({ name: 'Chai Point' });
    expect(svc.createOwnerInvite).toHaveBeenCalledWith('b1', 'o@x.test');
    // The form is gone: focus is on the panel around the link, not on <body>.
    expect(document.activeElement).toContainElement(screen.getByText(url('tok123')));
    expect(document.activeElement).not.toBe(document.body);
    await waitFor(() => expect(svc.fetchAdminBrands).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText(url('tok123'))).toBeNull();
  });

  // /admin is on admin., /join/owner on staff.: a link built from this page's origin opened on admin. and had to
  // redirect before the owner could sign in.
  it('builds the owner link on the staff host when this page is on the admin host', async () => {
    env.hosts = { customer: 'shop.test', staff: 'staff.shop.test', admin: window.location.host };
    svc.createBrand.mockResolvedValue(brand({}));
    svc.createOwnerInvite.mockResolvedValue({ invite, token: 'tok789' });
    render(<Restaurants />);
    await screen.findByText('No restaurants yet');
    await openForm();
    fill('Chai Point', 'o@x.test');
    fireEvent.click(screen.getByRole('button', { name: 'Create and get link' }));
    expect(
      await screen.findByText(`${window.location.protocol}//staff.shop.test/join/owner#tok789`),
    ).toBeInTheDocument();
  });

  it('keeps the brand when the invite fails and never creates a second one', async () => {
    svc.createBrand.mockResolvedValue(brand({}));
    svc.createOwnerInvite.mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'That email belongs to an admin.', { field: 'email' }),
    );
    svc.fetchAdminBrands.mockResolvedValueOnce([]).mockResolvedValue([brand({})]);
    render(<Restaurants />);
    await screen.findByText('No restaurants yet');
    await openForm();
    fill('Chai Point', 'o@x.test');
    fireEvent.click(screen.getByRole('button', { name: 'Create and get link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That email belongs to an admin.');
    // The form is gone and there is no link panel: focus goes back to the button, not to <body>.
    // The focus move is a passive effect, which may land a beat after the alert renders.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'New restaurant' })).toHaveFocus(),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Invite owner' }));
    expect(svc.createBrand).toHaveBeenCalledTimes(1);

    // Recovery: the row's own form (the last "Owner email", after the create form) sends a second invite.
    svc.createOwnerInvite.mockResolvedValueOnce({ invite, token: 'tok456' });
    fireEvent.change(screen.getAllByLabelText('Owner email').at(-1)!, {
      target: { value: 'fixed@x.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(url('tok456'))).toBeInTheDocument();
    expect(svc.createOwnerInvite).toHaveBeenLastCalledWith('b1', 'fixed@x.test');
    expect(svc.createBrand).toHaveBeenCalledTimes(1);
  });

  it('shows a taken slug on the name field', async () => {
    svc.createBrand.mockRejectedValue(
      new ApiError(409, 'SLUG_TAKEN', 'Another restaurant already uses that web address.', {
        field: 'slug',
      }),
    );
    render(<Restaurants />);
    await screen.findByText('No restaurants yet');
    await openForm();
    fill('Chai Point', 'o@x.test');
    fireEvent.click(screen.getByRole('button', { name: 'Create and get link' }));
    expect(await screen.findByText(/already uses that web address/)).toBeInTheDocument();
    expect(svc.createOwnerInvite).not.toHaveBeenCalled();
  });

  it('refuses a bad email before any call', async () => {
    render(<Restaurants />);
    await screen.findByText('No restaurants yet');
    await openForm();
    fill('Chai Point', 'nope');
    fireEvent.click(screen.getByRole('button', { name: 'Create and get link' }));
    await waitFor(() => expect(screen.getByLabelText('Owner email')).toBeInvalid());
    expect(svc.createBrand).not.toHaveBeenCalled();
  });

  it('keeps the create form behind "New restaurant"', async () => {
    render(<Restaurants />);
    await screen.findByText('No restaurants yet');
    expect(screen.queryByLabelText('Restaurant name')).toBeNull();
    await openForm();
    expect(screen.getByLabelText('Restaurant name')).toBeInTheDocument();
  });

  it('moves focus to the name field on open and back to the button on Cancel', async () => {
    render(<Restaurants />);
    await openForm();
    expect(screen.getByLabelText('Restaurant name')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Restaurant name')).toBeNull();
    expect(screen.getByRole('button', { name: 'New restaurant' })).toHaveFocus();
    expect(svc.createBrand).not.toHaveBeenCalled();
  });

  it('lists a brand with an expired invite above an owned one, each with its status', async () => {
    svc.fetchAdminBrands.mockResolvedValue([
      brand({ id: 'a', name: 'Alpha', owner: { id: 'u', name: 'Olive', email: 'olive@x.test' } }),
      brand({ id: 'z', name: 'Zed', invite: { ...invite, expiresAt: '2000-01-01T00:00:00Z' } }),
    ]);
    render(<Restaurants />);
    const rows = await screen.findAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Zed');
    expect(rows[0]).toHaveTextContent('Invite expired');
    expect(rows[1]).toHaveTextContent('Alpha');
  });

  it('invites an owner from a brand with none', async () => {
    svc.fetchAdminBrands.mockResolvedValue([brand({})]);
    svc.createOwnerInvite.mockResolvedValue({ invite, token: 'abc' });
    render(<Restaurants />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite owner' }));
    fireEvent.change(screen.getByLabelText('Owner email'), {
      target: { value: 'o@x.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(url('abc'))).toBeInTheDocument();
    await waitFor(() => expect(svc.fetchAdminBrands).toHaveBeenCalledTimes(2));
  });

  it('revokes only after confirming, then reloads', async () => {
    svc.fetchAdminBrands.mockResolvedValue([brand({ invite })]);
    svc.revokeOwnerInvite.mockResolvedValue(undefined);
    render(<Restaurants />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke invite for o@x.test' }));
    expect(svc.revokeOwnerInvite).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(svc.revokeOwnerInvite).toHaveBeenCalledWith('b1', 'i1'));
    await waitFor(() => expect(svc.fetchAdminBrands).toHaveBeenCalledTimes(2));
  });

  it('New link issues a fresh link for the open invite email and reloads', async () => {
    svc.fetchAdminBrands.mockResolvedValue([brand({ invite })]);
    svc.createOwnerInvite.mockResolvedValue({ invite, token: 'fresh' });
    render(<Restaurants />);
    fireEvent.click(await screen.findByRole('button', { name: 'New link' }));
    expect(await screen.findByText(url('fresh'))).toBeInTheDocument();
    expect(svc.createOwnerInvite).toHaveBeenCalledWith('b1', 'o@x.test');
    await waitFor(() => expect(svc.fetchAdminBrands).toHaveBeenCalledTimes(2));
  });

  it('locks every invite action while one is in flight, so a one-time link is never replaced', async () => {
    svc.fetchAdminBrands.mockResolvedValue([
      brand({ id: 'a', name: 'A', invite }),
      brand({ id: 'b', name: 'B', invite: { ...invite, id: 'i2', email: 'p@x.test' } }),
    ]);
    let resolve!: (v: unknown) => void;
    svc.createOwnerInvite.mockReturnValueOnce(new Promise((res) => (resolve = res)));
    render(<Restaurants />);
    const buttons = await screen.findAllByRole('button', { name: 'New link' });
    fireEvent.click(buttons[0]!);
    await waitFor(() => expect(buttons[1]).toBeDisabled());
    fireEvent.click(buttons[1]!);
    expect(svc.createOwnerInvite).toHaveBeenCalledTimes(1);
    resolve({ invite, token: 'first' });
    expect(await screen.findByText(url('first'))).toBeInTheDocument();
    // The link stays locked until the admin is done with it.
    expect(screen.getAllByRole('button', { name: 'New link' })[1]).toBeDisabled();
    expect(screen.getByRole('button', { name: 'New restaurant' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getAllByRole('button', { name: 'New link' })[1]).toBeEnabled();
    expect(screen.getByRole('button', { name: 'New restaurant' })).toBeEnabled();
  });

  // StagingTeam assigning an OWNER revokes that brand's open invite on the server; the page then bumps reloadSignal.
  describe('after an owner is assigned elsewhere', () => {
    const owner = { id: 'u', name: 'Olive', email: 'olive@x.test' };
    const two = (ownerOf?: 'a' | 'b') => [
      brand({ id: 'a', name: 'A', invite, owner: ownerOf === 'a' ? owner : null }),
      brand({
        id: 'b',
        name: 'B',
        invite: { ...invite, id: 'i2', email: 'p@x.test' },
        owner: ownerOf === 'b' ? owner : null,
      }),
    ];

    async function showLinkForA() {
      svc.fetchAdminBrands.mockResolvedValue(two());
      svc.createOwnerInvite.mockResolvedValue({ invite, token: 'dead' });
      const view = render(<Restaurants reloadSignal={0} />);
      fireEvent.click((await screen.findAllByRole('button', { name: 'New link' }))[0]!);
      expect(await screen.findByText(url('dead'))).toBeInTheDocument();
      return view;
    }

    it('hides the link of that brand and unlocks the invite buttons', async () => {
      const view = await showLinkForA();
      svc.fetchAdminBrands.mockResolvedValue(two('a'));
      view.rerender(<Restaurants reloadSignal={1} />);
      await waitFor(() => expect(screen.queryByText(url('dead'))).toBeNull());
      expect(screen.getByRole('button', { name: 'New link' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'New restaurant' })).toBeEnabled();
    });

    it("keeps another brand's link", async () => {
      const view = await showLinkForA();
      svc.fetchAdminBrands.mockResolvedValue(two('b'));
      view.rerender(<Restaurants reloadSignal={1} />);
      expect(await screen.findByText(/Owner: Olive/)).toBeInTheDocument();
      expect(screen.getByText(url('dead'))).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'New restaurant' })).toBeDisabled();
    });
  });
});
