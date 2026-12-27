import { tr } from '../lib/i18n';

/**
 * The server's fixed sentences that staff can meet on a failed call, kept as the server words them: a screen shows
 * `t(err.message)`, so one of these reads in Hindi and anything else (a sentence built from an order, a count, an item)
 * reads as the server wrote it. Never imported: the tr() calls are how the coverage test knows each one needs its
 * Hindi in hi.ts, and serverMessages.test.ts holds each to the server's own source, so a reworded message fails there
 * instead of quietly losing its translation.
 */
export const SERVER_MESSAGES: readonly string[] = [
  tr('That code does not match an order ready here.'),
  tr('Too many wrong codes for this order. Check the name and token to hand it over.'),
  tr('Pickup codes are not set up here. Check the name and token to hand it over.'),
  tr('Please sign in to continue.'),
  tr('You do not have permission to do that.'),
  tr('We could not find what you were looking for.'),
  tr('The request body is too large.'),
  tr('Too many requests. Please wait a minute and try again.'),
  tr('Another store already uses that web address. Choose another.'),
  tr('Add an address, weekly hours and at least one available item before publishing.'),
  tr('That person is already on the team or has an open invite.'),
  tr('Store not found.'),
  tr('Order not found.'),
  tr('Item not found.'),
  tr('Option not found.'),
  tr('Expense not found.'),
  tr('Choose a day from 2020 up to today.'),
  tr('Invite not found.'),
  tr('Upload not found.'),
  tr('Group not found.'),
  tr('Member not found.'),
  tr('Exception not found.'),
  tr('The pause must end in the future.'),
  tr('A published store needs an address.'),
  tr('Opening times on a day cannot overlap.'),
  tr('That stock change is not valid.'),
  tr('Please enter a valid email address.'),
  tr('You cannot do that at this store.'),
  tr('Only the owner can revoke a manager invite.'),
  tr('Only the owner can remove a manager.'),
  tr('Only the owner can invite a manager.'),
  tr('That account no longer exists. Please sign in again.'),
  tr("It's been more than 24 hours since this customer wrote, so WhatsApp won't deliver a reply."),
  tr('This café is not on WhatsApp yet.'),
  tr('Chat not found.'),
  tr('This chat went back to the bot.'),
  tr('The customer asked for the café again. Read their new messages first.'),
  // A refused menu item (the CSV import), with today's limits filled in.
  tr('Invalid characters in input.'),
  tr('Name must be at least 2 characters.'),
  tr('Name must be at most 80 characters.'),
  tr('Description must be at most 300 characters.'),
  tr('Category must be at most 40 characters.'),
  tr('Category is required.'),
  tr('Price must be a whole number of rupees.'),
  tr('Price must be at least ₹1.'),
  tr('Price must be at most ₹100000.'),
  tr('Diet must be VEG, NON_VEG or EGG.'),
  tr('Stock cannot be negative.'),
  tr('Stock must be at most 100000.'),
  tr('Extra time cannot be negative.'),
  tr('Extra time must be at most 60 minutes.'),
  tr('A menu can have at most 500 items. Archive one before adding another.'),
];
