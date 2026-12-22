import { APP_TITLE } from '../../config/app';
import type { LegalDocument } from './types';

// The rules an order follows (cancelling, refunds, a café that cannot make it, complaints) are the Policies page's,
// built from the site settings; these terms point there rather than repeat a number that an admin can change. Written
// to India's Consumer Protection Act 2019, the Consumer Protection (E-Commerce) Rules 2020 and the IT Act 2000.

export const terms: LegalDocument = {
  title: 'Terms of use',
  effectiveFrom: '2026-12-21',
  intro: [
    `These terms apply when you use ${APP_TITLE} to order food from campus cafés and collect it. Please read them with our Privacy policy and the Policies and contact page, which are part of them. By creating an account or placing an order, you agree to them.`,
    `“We” and “us” means the business that runs ${APP_TITLE}, whose legal name and address are on the Policies and contact page. “You” means the person using it.`,
  ],
  sections: [
    {
      heading: 'What we do, and what the café does',
      blocks: [
        `${APP_TITLE} is an online platform. We show you cafés’ menus, take your order and payment, pass the order to the café and keep you updated. Each café is an independent business: it sets its menu and prices, prepares the food, and is responsible for its quality, safety, hygiene and food licences, and for the information about the food it shows.`,
      ],
    },
    {
      heading: 'Your account',
      blocks: [
        {
          list: [
            'You must be 18 or over to create an account.',
            'Give your real name and a phone number and email address that are yours, and keep them up to date.',
            'Keep your password to yourself. You are responsible for what happens on your account; tell us at once if you think someone else has used it.',
            'One account per person. An account cannot be sold or handed to someone else.',
          ],
        },
      ],
    },
    {
      heading: 'Ordering and prices',
      blocks: [
        {
          list: [
            'Prices are in Indian rupees. The total you see when you pay is everything you pay: no taxes or fees are added on top.',
            'An order is placed once your payment succeeds. A café may decline an order it cannot make, for example when an item has run out or it is closing; you then get back everything you paid.',
            'Menus, stock and opening hours change during the day. The pickup time we show is the café’s estimate, not a promise.',
            'If you have an allergy or a dietary need, check with the café before you order. The café’s descriptions are its own, and a kitchen may handle common allergens.',
          ],
        },
      ],
    },
    {
      heading: 'Payment',
      blocks: [
        'You pay through a licensed payment provider, on its own secure page, using the methods it offers. The provider’s terms also apply to your payment. We never see or store your card number, CVV, UPI PIN or bank login.',
        'If money leaves your account but the order is not placed, it is returned to you automatically. If it has not arrived after the time your bank usually takes, contact us.',
      ],
    },
    {
      heading: 'Cancelling, refunds and problems',
      blocks: [
        'When you may cancel, how refunds work, and what to do if something is wrong with an order are set out on the Policies and contact page, and each order shows its cancellation terms before you pay. We charge no fee for cancelling.',
      ],
    },
    {
      heading: 'Collecting your order',
      blocks: [
        'Collect your order at the café’s counter, showing the order number or pickup code the app gives you. Food is made for you, so please collect it soon after it is ready. A café may ask to see the order on your phone before handing it over.',
      ],
    },
    {
      heading: 'Using the service fairly',
      blocks: [
        'You agree not to:',
        {
          list: [
            'place orders you do not mean to collect, or use someone else’s account or payment method;',
            'make false complaints or refund claims;',
            'abuse, threaten or harass café staff or other people;',
            'interfere with the service: overload it, probe it for weaknesses, get around its limits, or copy its data with automated tools;',
            'use it for anything unlawful.',
          ],
        },
        'If you do, we may limit or suspend your account. Unless the law or a risk to others prevents it, we will tell you why and give you a chance to reply.',
      ],
    },
    {
      heading: 'If you work at a café',
      blocks: [
        'Café owners, managers and staff also follow their café’s agreement with us. You may use customers’ details only to prepare and hand over their orders, and must keep them confidential.',
      ],
    },
    {
      heading: 'Our content',
      blocks: [
        `${APP_TITLE}, its design and its software belong to us, and the menus and food photos to the cafés. You may use them only to order for yourself.`,
      ],
    },
    {
      heading: 'Availability and changes',
      blocks: [
        'We work to keep the service running, but it may sometimes be slow or unavailable, for example during maintenance or when a network fails. We may change or stop features. When we change these terms, the date at the top changes with them, and we will tell you in the app before a change that matters applies. Using the service after that means you accept the new terms.',
      ],
    },
    {
      heading: 'Our responsibility',
      blocks: [
        'Nothing in these terms takes away your rights as a consumer under Indian law, including the Consumer Protection Act, 2019.',
        'Within what the law allows, we are not responsible for losses we could not reasonably foresee, or for delays and failures caused by events outside our control. The café is responsible for the food it prepares. Where we are responsible for a loss with an order, our liability is limited to the amount you paid for that order.',
      ],
    },
    {
      heading: 'Closing your account',
      blocks: [
        'You may stop using the service at any time, and delete your account on the Profile page once no order, payment, refund or complaint of yours is still open (see the Privacy policy); a café owner or administrator writes to us instead. We may close an account that breaks these terms, as described above. Orders already placed are completed or refunded under the Policies and contact page.',
      ],
    },
    {
      heading: 'Complaints and disputes',
      blocks: [
        'Tell the café’s counter first; if that does not settle it, contact our grievance officer, named on the Policies and contact page, who acknowledges every complaint within 48 hours and resolves it within one month. You can also approach the consumer commissions under the Consumer Protection Act, 2019.',
        'These terms are governed by the laws of India, and, subject to your rights as a consumer, the courts of the city of our registered office have jurisdiction over any dispute.',
      ],
    },
  ],
};
