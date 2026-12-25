// The Postgres enums from supabase/migrations, as TypeScript types and runtime lists.
import { Constants, type Database } from './database';

type Enums = Database['public']['Enums'];

export type Role = Enums['user_role'];
export type OrderStatus = Enums['order_status'];
export type PaymentStatus = Enums['payment_status'];
export type PaymentState = Enums['payment_state'];
export type RefundState = Enums['refund_state'];
export type RefundReason = Enums['refund_reason'];
export type ActorType = Enums['actor_type'];
export type StoreRole = Enums['store_role'];
export type StoreStatus = Enums['store_status'];

export const ORDER_STATUSES = Constants.public.Enums.order_status;
export const ROLES = Constants.public.Enums.user_role;
export const STORE_ROLES = Constants.public.Enums.store_role;
export const STORE_STATUSES = Constants.public.Enums.store_status;
