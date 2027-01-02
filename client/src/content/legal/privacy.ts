import { APP_TITLE } from '../../config/app';
import type { LegalDocument } from './types';

// Every fact below is what the app does today; when the code changes one, this text changes in the same pull request.
// Where each comes from: the columns in docs/SCHEMA.md, the retention table in docs/JOBS.md ("Retention"; audit_log has
// no purge until P9.5, so its line names no period), the complaint-photo sweep (90 days after closing, docs/JOBS.md),
// the 30-day log groups (infra observability module), the client error-report scrub (docs/LOGGING.md "Client error
// reports"), the hosts in docs/DEPLOYMENT.md (ap-south-1), and the runtime hosts in .claude/rules/frontend.md §9 (Google
// Fonts). Erasure is Profile → Delete account (DELETE /api/me, delete_own_account; docs/SCHEMA.md). Written to India's DPDP Act 2023
// and DPDP Rules 2025.
// Ratings: submit_review and docs/SCHEMA.md; delete_own_account clears their comment and tags and keeps the stars and thumbs.

export const privacy: LegalDocument = {
  title: 'Privacy policy',
  effectiveFrom: '2027-01-02',
  intro: [
    `${APP_TITLE} lets you order food from campus cafés and collect it at the counter. This policy explains what personal data we collect when you use it, why, who we share it with, how long we keep it, and the rights you have under India’s Digital Personal Data Protection Act, 2023 and the rules made under it.`,
    `“We” and “us” means the business that runs ${APP_TITLE}, whose legal name and address are on the Policies and contact page. We decide why and how your personal data is used, which makes us its data fiduciary under the Act.`,
  ],
  sections: [
    {
      heading: 'What we collect',
      blocks: [
        {
          list: [
            'Your account: your name, email address, phone number and password. The password is stored only in a scrambled (hashed) form that nobody, including us, can read. If you sign in with Google instead, we receive from Google your name, your email address and whether Google has confirmed that address, and no password.',
            'Your orders: the café, the items and options you choose, the prices, any note you add, the name and phone number on the order, the pickup time, and each change to the order’s status.',
            'Your payments: the amount, whether the payment and any refund succeeded, the kind of payment (for example UPI or card) and the payment provider’s reference numbers. You pay on the payment provider’s own page, so we never see or store your card number, CVV, UPI PIN or bank login.',
            'Your complaints: what you write and any photos you choose to attach.',
            'Your ratings, if you rate a collected order: your stars for the café, a thumbs up or down for each dish, any tags you pick and any comment you write (up to 500 characters), linked to your account and that order.',
            'Notifications, if you turn them on: the delivery address your browser gives us for them, and your browser’s name and version.',
            'WhatsApp, if you use it with us: the WhatsApp number you link to your account, your WhatsApp profile name, the messages you send to a café’s number or ours, and whether you agreed to get order updates on WhatsApp.',
            'Security and service records: when each of your sign-ins was last used, so a device left idle is signed out; and records of the requests your device makes, which can include its IP address and browser type.',
            'Error reports: if the app fails, the page you were on and a technical description of the fault. Before a report leaves your device, email addresses, phone numbers and sign-in details are removed from it.',
            'If you work at a café: what you do in the staff and management screens, such as moving an order on or changing a menu item, is recorded against your account.',
          ],
        },
        'We do not collect your location, your contacts, or anything from other apps on your device, other than the WhatsApp messages you choose to send us.',
      ],
    },
    {
      heading: 'Why we use it',
      blocks: [
        {
          list: [
            'To create your account, keep it secure and let you sign in.',
            'To send your order to the café, let the café prepare it and hand it over, and tell you how it is going.',
            'To take payment, make refunds, and keep the accounts that tax and accounting law require.',
            'To answer your questions and complaints.',
            'To work out scores for cafés and dishes from ratings, and to show ratings to the café and other customers.',
            'To prevent fraud and misuse, keep the service secure, and find and fix faults.',
            'To meet our legal obligations, and to answer lawful requests from courts and authorities.',
          ],
        },
        'We do not sell your personal data, show you advertising, or use your data for any purpose not listed here.',
      ],
    },
    {
      heading: 'Your consent',
      blocks: [
        'We use your personal data with your consent, which you give when you create an account after being shown this policy, and, where the law allows it without consent, for purposes such as meeting a legal obligation or responding to a medical emergency.',
        'You can withdraw your consent at any time, as easily as you gave it, by writing to us (see “Your rights” below). Withdrawing it does not undo what was done before, and we must still keep the records the law requires. Without the details an order needs, we cannot take your orders.',
      ],
    },
    {
      heading: 'Who we share it with',
      blocks: [
        {
          list: [
            'The café you order from: your name, the order, its note and the order’s phone number, so it can prepare the order and reach you about it. Café staff see the phone numbers of their own café’s orders only, and each time they open one, that is recorded.',
            'The café whose WhatsApp number you write to: its staff can read your whole chat with that café, the bot’s answers included, with your WhatsApp profile name but never your number, so they can answer you.',
            'Ratings are meant to be public: where the app shows them, the café and other customers can see your stars, thumbs, tags and comment, so leave personal details out of a comment. A comment containing a word on our list of blocked words is held back and does not count towards any score unless an administrator publishes it.',
            'Our service providers, who handle data only on our instructions and under contract: Supabase (our database and sign-in) and Amazon Web Services (our servers, photo storage and logs); the payment provider that takes your payment and sends any refund; and the email service that delivers your password-reset codes.',
            'Google, only if you choose “Continue with Google”: it confirms who you are and sends us the details listed under “What we collect”; Google’s privacy policy covers what it does when you sign in there.',
            'Your browser’s push service (run by, for example, Google, Apple or Mozilla), only if you turn on notifications, to deliver them to you.',
            'Meta, which runs WhatsApp: your phone number and a one-time code when you confirm a phone number (we send the code on WhatsApp); and, only if you use WhatsApp with us, the order updates you agreed to get there and our replies to the messages you send.',
            'Google Fonts, from which the app loads its typeface. Your browser’s request for the font shows your IP address to Google, and Google’s privacy policy covers that request.',
            'Courts, the police, tax and other authorities, when the law requires us to.',
            'A business that takes over ours, if it is sold or merged, which must then keep to this policy.',
          ],
        },
      ],
    },
    {
      heading: 'Where it is stored',
      blocks: [
        'Our database, files and servers are in India, in the Mumbai region of Supabase and Amazon Web Services. Some of the providers above, such as Google, Meta and the browser push services, may handle the little data they receive outside India, as the law allows except for countries the Government of India restricts.',
      ],
    },
    {
      heading: 'How long we keep it',
      blocks: [
        {
          list: [
            'Your account: while it is open. When you delete it, your name, email and phone number are removed at once, from your orders too, and your notifications, devices and sign-in activity records are deleted at once. Our sign-in provider also removes its copy of your email and ends your sessions with it, at the same time or, if it cannot be reached just then, as soon as it can; if that still fails, we finish it by hand. From the moment you delete the account, the app refuses every request made with it. The orders themselves stay, without your details, for as long as the law requires.',
            'Orders, payments and refunds: for as long as tax and accounting law requires, currently up to eight years after the end of the financial year, and only for that purpose once your account is closed.',
            'Ratings and comments: you can change a rating for 24 hours after you first give it, or until the time allowed for rating that order runs out (a set number of days after you collect it), whichever comes first. We have no set date for removing ratings. When you delete your account, your comments and tags are removed at once; your stars and thumbs stay, without your name, email address or phone number, and still count towards scores.',
            'Complaints: the complaint with the order’s records; any photos for 90 days after the complaint is closed.',
            'In-app notifications: 30 days.',
            'WhatsApp: the messages you exchange with a café or with us, 90 days; records of the updates we sent you, 62 days; the technical notices WhatsApp sends us about messages, 14 days; your linked number, until you unlink it or delete your account; the record of your chat with each café (your WhatsApp number, your WhatsApp profile name and where the conversation stands), for as long as that café uses the service, or until you ask us to delete it; a cart you send from the chat to the website ("Review and pay": its items and your WhatsApp number), deleted by the nightly cleanup once a day has passed since its link expired, so at most two days after it expires.',
            'Notification delivery details: until you turn notifications off or your browser withdraws them.',
            'Sign-in activity: until that sign-in ends.',
            'Server records of requests: 30 days.',
            'Records of what café staff and administrators do: as long as they are needed to keep the service secure and settle disputes.',
          ],
        },
        'We may keep data longer where the law requires it, or where it is needed for a dispute or investigation that is still open.',
      ],
    },
    {
      heading: 'Your rights',
      blocks: [
        'Under the Digital Personal Data Protection Act, 2023 you have the right:',
        {
          list: [
            'to a summary of the personal data we hold about you, what we do with it, and who we have shared it with;',
            'to have it corrected, completed or updated (you can change your phone number yourself on the Profile page);',
            'to have it erased: delete your account yourself on the Profile page (once no order, payment, refund or complaint of yours is still open; a café owner’s or administrator’s account cannot be deleted there, so write to us instead), or ask us to;',
            'to withdraw your consent;',
            'to have a complaint about how we handle your data heard by our grievance officer;',
            'to nominate someone to use these rights for you if you die or become unable to.',
          ],
        },
        'To use any of them, write to the grievance officer or the support address on the Policies and contact page from the email address on your account, so we can confirm it is you. We reply within one month. If you are not satisfied with our answer, you may complain to the Data Protection Board of India.',
      ],
    },
    {
      heading: 'Children',
      blocks: [
        `${APP_TITLE} is for people aged 18 or over, and we do not knowingly collect personal data from anyone younger. If you believe a child has created an account, tell us and we will delete it.`,
      ],
    },
    {
      heading: 'Cookies and storage on your device',
      blocks: [
        'We use no advertising or tracking cookies, and no analytics service runs in the app. The app keeps a few things in your browser’s storage so that it works and opens quickly on a slow connection: your sign-in, your cart, a copy of the menus and settings, and your language. Signing out removes your sign-in and anything personal kept there.',
      ],
    },
    {
      heading: 'How we protect it',
      blocks: [
        'Every connection to the app is encrypted. Passwords are hashed. Each person who works on the service, at a café or for us, sees only the data their role needs, and opening a customer’s phone number is recorded. Sign-ins left unused expire.',
        'No system is perfectly secure. If a breach affects your personal data, we will tell you and the Data Protection Board of India as the law requires, with what happened and what you can do.',
      ],
    },
    {
      heading: 'Changes to this policy',
      blocks: [
        'When we change this policy, the date at the top changes with it. If a change affects how we use your personal data in a way that matters, we will tell you in the app before it applies, and ask for your consent again where the law requires it.',
      ],
    },
    {
      heading: 'Contact',
      blocks: [
        'Questions about this policy and requests about your data go to the grievance officer or the support address on the Policies and contact page.',
      ],
    },
  ],
};
