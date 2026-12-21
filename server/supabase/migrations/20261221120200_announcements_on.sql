-- P7-B PR 18 finishes the banner, so its flag turns itself on (the user, 15 December 2026); an admin can turn it off.
update public.feature_flags set enabled = true where key = 'announcements';
