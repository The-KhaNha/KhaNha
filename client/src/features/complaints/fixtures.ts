import type { Complaint, HandledComplaint } from '../../types/api';

export const complaint = (over: Partial<Complaint> = {}): Complaint => ({
  id: 'c1',
  order: { id: 'o1', orderNumber: 12, pickupToken: '482', storeName: 'Campus Café' },
  kind: 'WRONG_ITEM',
  body: 'I got a tea, not a coffee',
  status: 'OPEN',
  resolution: null,
  resolutionNote: null,
  photo: null,
  createdAt: '2026-12-18T00:00:00.000Z',
  resolvedAt: null,
  ...over,
});

export const handled = (over: Partial<HandledComplaint> = {}): HandledComplaint => ({
  ...complaint(),
  customerName: 'Asha',
  escalationReason: null,
  storeNote: null,
  ...over,
});
