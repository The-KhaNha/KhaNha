import { describe, expect, it } from 'vitest';
import { keptTranslated, placeholders, rawEnglish, translationCalls } from '../test/i18nScan';
import hi from './hi';

/*
 * The staff section is shown in Hindi (lib/i18n.ts). Two failures would go unseen by every other test, because English
 * stays the default: a string with no Hindi, and a new English string nobody wrapped. This file is what stops both.
 */

const sources = import.meta.glob(
  ['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}', '!/src/test/**'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
) as Record<string, string>;

/** The Hindi of a text that is the same word in both scripts' common use, or Latin on purpose: key → why. */
const LATIN_OK: Record<string, string> = {};

describe('the Hindi catalog covers every translated text', () => {
  const keys = new Set<string>();
  const problems: string[] = [];
  for (const [file, text] of Object.entries(sources)) {
    const found = translationCalls(text);
    for (const key of found.keys) keys.add(key);
    problems.push(...found.problems.map((p) => `${file} ${p}`));
  }

  it('builds no text at run time: a catalog cannot hold what is not written down', () => {
    expect(problems, 'use {placeholders}: t("Updated {ago}", { ago })').toEqual([]);
  });

  it('has Hindi for every t() and tr() text in the source', () => {
    const missing = [...keys].filter((key) => !Object.hasOwn(hi, key));
    expect(missing, 'add each to i18n/hi.ts').toEqual([]);
  });

  it('keeps no Hindi entry whose English text left the source', () => {
    const unused = Object.keys(hi).filter((key) => !keys.has(key));
    expect(unused, 'a reworded English text orphans its Hindi: update the key').toEqual([]);
  });

  it('keeps the {placeholders} of each text in its Hindi', () => {
    const wrong = Object.entries(hi).filter(
      ([key, text]) => placeholders(key).join() !== placeholders(text).join(),
    );
    expect(wrong.map(([key]) => key)).toEqual([]);
  });

  it('writes Hindi in Devanagari, never an empty or copied English text', () => {
    const bad = Object.entries(hi)
      .filter(([key, text]) => !Object.hasOwn(LATIN_OK, key) && !/[ऀ-ॿ]/.test(text))
      .map(([key]) => key);
    expect(bad, 'translate it, or list it in LATIN_OK with the reason').toEqual([]);
  });
});

/** Where staff text lives. A new file here must be classified below, or this test names it. */
const AREAS = [
  /^\/src\/features\/manage\/[^/]+$/,
  /^\/src\/pages\/(Manage[A-Za-z]*|StaffChats|StaffDashboard)\.tsx$/,
  /^\/src\/features\/orders\/(OrderDetailSheet|OrderTimeline|PauseControl|Staff[A-Za-z]*|VerifyPickup|orderStatus|staffBoardRules|useOrders|useOrderAlert|useQrScanner)\.tsx?$/,
  /^\/src\/features\/auth\/RequireMembership\.tsx$/,
  /^\/src\/features\/notifications\/PushAsk\.tsx$/,
  /^\/src\/features\/stock\/[^/]+$/,
  /^\/src\/features\/whatsapp\/(Chat[A-Za-z]*|chatRules|useChats)\.tsx?$/,
  /^\/src\/features\/reviews\/(manageReviewRules|ReasonSheet|ReviewList|useReviewPages)\.tsx?$/,
];

/** Translated: scanned for English that no t() or tr() covers. */
const DONE: string[] = [
  '/src/components/BottomNav.tsx',
  '/src/components/ConfirmSheet.tsx',
  '/src/components/ErrorState.tsx',
  '/src/components/InviteLink.tsx',
  '/src/components/PageBoundary.tsx',
  '/src/components/Select.tsx',
  '/src/components/StatusBadge.tsx',
  '/src/components/TimeText.tsx',
  '/src/components/TopBar.tsx',
  '/src/features/auth/RequireMembership.tsx',
  '/src/features/complaints/AnswerSheet.tsx',
  '/src/features/complaints/ComplaintCard.tsx',
  '/src/features/complaints/ComplaintPhoto.tsx',
  '/src/features/complaints/ComplaintPhotoSend.tsx',
  '/src/features/complaints/HandledComplaints.tsx',
  '/src/features/complaints/OfficerComplaints.tsx',
  '/src/features/complaints/ReportProblem.tsx',
  '/src/features/complaints/ReportSheet.tsx',
  '/src/features/complaints/complaintRules.ts',
  '/src/features/complaints/useComplaints.ts',
  '/src/features/manage/CopyDaysSheet.tsx',
  '/src/features/manage/DeleteFlow.tsx',
  '/src/features/reviews/manageReviewRules.ts',
  '/src/features/reviews/ReasonSheet.tsx',
  '/src/features/reviews/ReviewList.tsx',
  '/src/features/reviews/useReviewPages.ts',
  '/src/features/manage/costRules.ts',
  '/src/features/manage/CostList.tsx',
  '/src/features/manage/ExpenseList.tsx',
  '/src/features/manage/csvRules.ts',
  '/src/features/manage/MenuImportSheet.tsx',
  '/src/features/manage/acceptanceRules.ts',
  '/src/features/manage/ExceptionList.tsx',
  '/src/features/manage/GoLive.tsx',
  '/src/features/manage/ItemEditor.tsx',
  '/src/features/manage/ModifierGroupEditor.tsx',
  '/src/features/manage/OpenBranch.tsx',
  '/src/features/manage/PhotoField.tsx',
  '/src/features/manage/PushSheet.tsx',
  '/src/features/manage/StaffShellNav.tsx',
  '/src/features/manage/TimeSelect.tsx',
  '/src/features/manage/WeekGrid.tsx',
  '/src/features/manage/DaysBeforeSelect.tsx',
  '/src/features/manage/PreOrderForm.tsx',
  '/src/features/manage/PreOrderRuns.tsx',
  '/src/features/manage/preOrderRules.ts',
  '/src/features/manage/BannerSlideForm.tsx',
  '/src/features/manage/bannerRules.ts',
  '/src/features/manage/etaRules.ts',
  '/src/features/manage/hoursRules.ts',
  '/src/features/manage/manageRules.ts',
  '/src/features/manage/menuRules.ts',
  '/src/features/manage/pushRules.ts',
  '/src/features/manage/storeProfileRules.ts',
  '/src/features/manage/storeSettingsRules.ts',
  '/src/features/manage/useManage.ts',
  '/src/features/manage/useManageMenu.ts',
  '/src/features/manage/useModifierGroups.ts',
  '/src/features/manage/usePhotoField.ts',
  '/src/features/manage/usePhotoUpload.ts',
  '/src/features/manage/useStoreEntries.ts',
  '/src/features/notifications/PushAsk.tsx',
  '/src/features/notifications/usePush.ts',
  '/src/features/orders/OrderDetailSheet.tsx',
  '/src/features/orders/OrderLine.tsx',
  '/src/features/orders/OrderTimeline.tsx',
  '/src/features/orders/PauseControl.tsx',
  '/src/features/orders/StaffAcceptCountdown.tsx',
  '/src/features/orders/StaffBoard.tsx',
  '/src/features/orders/StaffFilters.tsx',
  '/src/features/orders/StaffNewOrderNotice.tsx',
  '/src/features/orders/StaffHeader.tsx',
  '/src/features/orders/StaffPrepList.tsx',
  '/src/features/orders/StaffPreorders.tsx',
  '/src/features/orders/StaffOrderCard.tsx',
  '/src/features/orders/StaffRejectSheet.tsx',
  '/src/features/orders/VerifyPickup.tsx',
  '/src/features/orders/orderStatus.ts',
  '/src/features/orders/staffBoardRules.ts',
  '/src/features/orders/useOrderAlert.ts',
  '/src/features/orders/useOrders.ts',
  '/src/features/orders/useQrScanner.ts',
  '/src/features/stock/StockList.tsx',
  '/src/features/stock/stockRules.ts',
  '/src/features/stock/useStock.ts',
  '/src/features/whatsapp/ChatBubble.tsx',
  '/src/features/whatsapp/ChatList.tsx',
  '/src/features/whatsapp/ChatPhoto.tsx',
  '/src/features/whatsapp/ChatPhotoPicker.tsx',
  '/src/features/whatsapp/chatRules.ts',
  '/src/features/whatsapp/ChatThread.tsx',
  '/src/features/whatsapp/useChats.ts',
  '/src/lib/format.ts',
  '/src/pages/Manage.tsx',
  '/src/pages/ManageComplaints.tsx',
  '/src/pages/ManageCosts.tsx',
  '/src/pages/ManageHours.tsx',
  '/src/pages/ManagePolicy.tsx',
  '/src/pages/ManagePreOrders.tsx',
  '/src/pages/ManageBanner.tsx',
  '/src/pages/ManageMenu.tsx',
  '/src/pages/ManageProfile.tsx',
  '/src/pages/ManageReviews.tsx',
  '/src/pages/ManageSettings.tsx',
  '/src/pages/ManageStock.tsx',
  '/src/pages/ManageStore.tsx',
  '/src/pages/ManageTeam.tsx',
  '/src/pages/NotFound.tsx',
  '/src/pages/StaffChats.tsx',
  '/src/pages/StaffDashboard.tsx',
];

/** English that stays in a translated file on purpose: `file|text` → why. */
const ALLOWED_ENGLISH: Record<string, string> = {
  '/src/features/manage/hoursRules.ts|Closed for':
    'prefills the label of a special day, which customers read ("Closed for Diwali"): it must stay in their language',
  '/src/features/manage/hoursRules.ts|Late hours':
    'prefills the label of a special day, which customers read: it must stay in their language',
  "/src/features/manage/usePhotoUpload.ts|That photo can't be used: .":
    "embeds the server's own English reason, which this build cannot translate",
  '/src/features/orders/PauseControl.tsx|Taking orders in person only for now':
    "the message customers see during an outage, sent as typed: it must stay in the customers' language",
  '/src/features/complaints/HandledComplaints.tsx|open':
    "a view id (it picks the list), never shown: the label is t('Open')",
  '/src/features/complaints/HandledComplaints.tsx|resolved':
    "a view id (it picks the list), never shown: the label is t('Answered')",
  '/src/pages/StaffDashboard.tsx|orders':
    "a view id (it picks the tab), never shown: the label is t('Orders')",
  '/src/pages/StaffDashboard.tsx|stock':
    "a view id (it picks the tab), never shown: the label is t('Stock')",
  '/src/pages/StaffDashboard.tsx|No board command for ':
    'a developer error that is caught and never shown (the catch shows "Something went wrong.")',
};

describe('no English text is left bare in a translated staff file', () => {
  it('classifies every file of the staff areas, and names none that is gone', () => {
    const inAreas = Object.keys(sources).filter((file) => AREAS.some((area) => area.test(file)));
    expect(
      inAreas.filter((file) => !DONE.includes(file)),
      'a new staff file: translate it and add it to DONE',
    ).toEqual([]);
    expect(
      DONE.filter((file) => !(file in sources)),
      'a renamed or deleted file: update the list',
    ).toEqual([]);
  });

  it.each(DONE)('%s wraps every user-visible English text in t() or tr()', (file) => {
    const bare = rawEnglish(sources[file] ?? '')
      .filter((found) => !Object.hasOwn(ALLOWED_ENGLISH, `${file}|${found.text}`))
      .map((found) => `${file}:${found.line} ${JSON.stringify(found.text)}`);
    expect(bare, 'wrap it in t() or tr() and add its Hindi, or allow it with a reason').toEqual([]);
  });
});

describe('no translated sentence is kept in state', () => {
  // A sentence translated when it was made keeps that language through a switch: keep the message, draw it with t().
  it.each(DONE)('%s hands no message setter a t() result', (file) => {
    expect(
      keptTranslated(sources[file] ?? '').map((line) => `${file}:${line}`),
      'keep the untranslated message (tr(), err.message, errorText) and draw it with t()',
    ).toEqual([]);
  });
});
