import type { CancellationPolicy } from '../types/api';

/** The default policy the API sends for a store with none of its own (STANDARD as version 0, P5 PR 04). */
export const STANDARD_POLICY: CancellationPolicy = {
  version: 0,
  template: 'STANDARD',
  rules: [
    { stage: 'AWAITING_ACCEPTANCE', customerMayCancel: true, refundPercent: 100 },
    { stage: 'PLACED', withinMinutesOfPayment: 2, customerMayCancel: true, refundPercent: 100 },
    { stage: 'PLACED', customerMayCancel: true, refundPercent: 50 },
    { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
    { stage: 'READY', customerMayCancel: false, refundPercent: 0 },
  ],
  summary:
    'Before preparing starts: a full refund within 2 minutes of paying, then 50% back. No cancellation once preparing starts.',
};
