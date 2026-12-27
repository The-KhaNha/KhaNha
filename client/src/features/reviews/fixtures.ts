import type { ManagedReview } from '../../types/api';

export const managedReview = (over: Partial<ManagedReview> = {}): ManagedReview => ({
  id: 'r1',
  storeId: 's1',
  storeName: 'Chai Point',
  orderId: 'o1',
  rating: 4,
  comment: 'Hot and quick',
  tags: ['great_taste'],
  items: [],
  createdAt: '2026-12-20T10:00:00.000Z',
  author: 'Asha S.',
  status: 'PUBLISHED',
  reported: null,
  moderated: null,
  ...over,
});
