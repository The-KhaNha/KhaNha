-- Who answers for the platform, shown on the public /policies page (P7-B.7): the grievance officer and the seller's
-- details the Consumer Protection (E-Commerce) Rules, 2020 ask for (rules 4(2), 4(4), 4(5)). Empty until an admin types
-- them in; the page leaves an empty one out. Bounds: server/src/schemas/limits.ts `legal`.
alter table public.site_settings
  add column grievance_officer_name text not null default '' check (char_length(grievance_officer_name) <= 80),
  add column grievance_officer_designation text not null default ''
    check (char_length(grievance_officer_designation) <= 80),
  add column grievance_officer_email text not null default '' check (char_length(grievance_officer_email) <= 254),
  add column grievance_officer_phone text not null default '' check (char_length(grievance_officer_phone) <= 30),
  add column seller_legal_name text not null default '' check (char_length(seller_legal_name) <= 120),
  add column seller_address text not null default '' check (char_length(seller_address) <= 300),
  add column support_email text not null default '' check (char_length(support_email) <= 254);
