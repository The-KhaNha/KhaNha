import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeOrder } from '../../test/orderFixture';
import { OrderHero } from './OrderHero';
import type { Refund } from '../../types/api';

const refund: Refund = {
  amountPaise: 12000,
  state: 'PROCESSING',
  reason: 'CUSTOMER_CANCELLED',
  reference: null,
  requestedAt: '2026-12-20T10:00:00.000Z',
  processedAt: null,
};

const hero = (overrides: Parameters<typeof makeOrder>[0]) =>
  render(<OrderHero order={makeOrder(overrides)} onReorder={vi.fn()} reordering={false} />);

describe('OrderHero refunds', () => {
  it('a cancelled paid order says its money goes back and shows the refund', () => {
    hero({ status: 'CANCELLED', refunds: [refund] });
    expect(screen.getByText(/goes back to the account you paid from/)).toBeInTheDocument();
    expect(screen.queryByText(/weren't charged/)).not.toBeInTheDocument();
    expect(screen.getByText('Refund on its way · ₹120')).toBeInTheDocument();
  });

  it('a rejected order shows its refund too', () => {
    hero({
      status: 'REJECTED',
      refunds: [{ ...refund, reason: 'LATE_PAYMENT', state: 'PROCESSED' }],
    });
    expect(screen.getByText('Refunded · ₹120')).toBeInTheDocument();
  });

  it('an order with no refund shows no refund line', () => {
    hero({ status: 'CANCELLED', refunds: [] });
    expect(screen.queryByText(/Refund/)).not.toBeInTheDocument();
  });
});

describe('OrderHero acceptance', () => {
  it('waits for the café with a live countdown and the refund promise', () => {
    hero({
      status: 'AWAITING_ACCEPTANCE',
      acceptanceDeadline: new Date(Date.now() + 151_000).toISOString(),
    });
    expect(
      screen.getByText(
        /Waiting for Campus Cafe to confirm \(2:[34]\d left\)… you get a full refund automatically if they can't/,
      ),
    ).toBeInTheDocument();
  });

  it.each([
    ['OUT_OF_STOCK', 'Out of stock'],
    ['TOO_BUSY', 'Too busy right now'],
    ['CLOSING', 'Closing soon'],
    ['OTHER', "Couldn't be made"],
    ['ACCEPTANCE_TIMEOUT', "Didn't confirm in time"],
  ] as const)('a rejected order says why: %s', (statusReason, words) => {
    hero({ status: 'REJECTED', statusReason, refunds: [refund] });
    expect(screen.getByText(new RegExp(`^${words}\\.`))).toBeInTheDocument();
    expect(screen.getByText('Refund on its way · ₹120')).toBeInTheDocument();
  });
});

describe('OrderHero pickup window (P5.9)', () => {
  it('a READY order says when to collect it by', () => {
    hero({ status: 'READY', pickupDeadline: '2026-12-21T08:15:00.000Z' });
    expect(screen.getByText(/^Collect by \d{1,2}:\d{2} (AM|PM)$/)).toBeInTheDocument();
  });

  it('a READY order with no deadline says nothing of one', () => {
    hero({ status: 'READY', pickupDeadline: null });
    expect(screen.queryByText(/Collect by/)).not.toBeInTheDocument();
  });

  it('an expired order paid online says the café has been paid', () => {
    hero({ status: 'EXPIRED', payment: { state: 'PAID', provider: 'fake' } });
    expect(
      screen.getByText(
        "Not collected. The café has been paid; if you're on your way, talk to them.",
      ),
    ).toBeInTheDocument();
  });

  it('an expired counter order (no payment) says nothing of one', () => {
    hero({ status: 'EXPIRED', payment: null });
    expect(
      screen.getByText("Not collected. If you're on your way, talk to the café."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/has been paid/)).not.toBeInTheDocument();
  });
});
