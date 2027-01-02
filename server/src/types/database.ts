export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      analytics_dirty: {
        Row: {
          business_date: string;
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          business_date: string;
          store_id: string;
        };
        Update: {
          business_date?: string;
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'analytics_dirty_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      analytics_item_daily: {
        Row: {
          business_date: string;
          gross_sales_paise: number;
          menu_item_id: string;
          qty_refunded: number;
          qty_sold: number;
          store_id: string;
          template_item_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          business_date: string;
          gross_sales_paise: number;
          menu_item_id: string;
          qty_refunded: number;
          qty_sold: number;
          store_id: string;
          template_item_id?: string | null;
        };
        Update: {
          business_date?: string;
          gross_sales_paise?: number;
          menu_item_id?: string;
          qty_refunded?: number;
          qty_sold?: number;
          store_id?: string;
          template_item_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'analytics_item_daily_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'analytics_item_daily_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      analytics_store_daily: {
        Row: {
          avg_accept_seconds: number | null;
          avg_prep_minutes: number | null;
          business_date: string;
          commission_paise: number;
          gross_sales_paise: number;
          net_sales_paise: number;
          new_customers: number;
          orders_cancelled: number;
          orders_collected: number;
          orders_expired: number;
          orders_paid: number;
          orders_rejected: number;
          p90_prep_minutes: number | null;
          rating_count: number;
          rating_sum: number;
          rebuilt_at: string;
          refunds_paise: number;
          sla_breaches: number;
          store_id: string;
          unique_customers: number;
        };
        ComputedFields: never;
        Insert: {
          avg_accept_seconds?: number | null;
          avg_prep_minutes?: number | null;
          business_date: string;
          commission_paise?: number;
          gross_sales_paise?: number;
          net_sales_paise?: number;
          new_customers?: number;
          orders_cancelled?: number;
          orders_collected?: number;
          orders_expired?: number;
          orders_paid?: number;
          orders_rejected?: number;
          p90_prep_minutes?: number | null;
          rating_count?: number;
          rating_sum?: number;
          rebuilt_at?: string;
          refunds_paise?: number;
          sla_breaches?: number;
          store_id: string;
          unique_customers?: number;
        };
        Update: {
          avg_accept_seconds?: number | null;
          avg_prep_minutes?: number | null;
          business_date?: string;
          commission_paise?: number;
          gross_sales_paise?: number;
          net_sales_paise?: number;
          new_customers?: number;
          orders_cancelled?: number;
          orders_collected?: number;
          orders_expired?: number;
          orders_paid?: number;
          orders_rejected?: number;
          p90_prep_minutes?: number | null;
          rating_count?: number;
          rating_sum?: number;
          rebuilt_at?: string;
          refunds_paise?: number;
          sla_breaches?: number;
          store_id?: string;
          unique_customers?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'analytics_store_daily_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      analytics_store_hourly: {
        Row: {
          avg_prep_minutes: number | null;
          business_date: string;
          hour: number;
          orders: number;
          prep_orders: number | null;
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          avg_prep_minutes?: number | null;
          business_date: string;
          hour: number;
          orders: number;
          prep_orders?: number | null;
          store_id: string;
        };
        Update: {
          avg_prep_minutes?: number | null;
          business_date?: string;
          hour?: number;
          orders?: number;
          prep_orders?: number | null;
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'analytics_store_hourly_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      announcements: {
        Row: {
          body: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          ends_at: string | null;
          id: string;
          image_url: string | null;
          kind: string;
          menu_item_id: string | null;
          position: number;
          starts_at: string;
          store_id: string | null;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          body?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          ends_at?: string | null;
          id?: string;
          image_url?: string | null;
          kind: string;
          menu_item_id?: string | null;
          position?: number;
          starts_at?: string;
          store_id?: string | null;
          title: string;
        };
        Update: {
          body?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          ends_at?: string | null;
          id?: string;
          image_url?: string | null;
          kind?: string;
          menu_item_id?: string | null;
          position?: number;
          starts_at?: string;
          store_id?: string | null;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'announcements_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'announcements_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'announcements_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      audit_log: {
        Row: {
          action: string;
          actor_id: string | null;
          actor_role: string | null;
          actor_type: Database['public']['Enums']['actor_type'];
          changes: Json | null;
          entity_id: string;
          entity_type: string;
          id: number;
          occurred_at: string;
          reason: string | null;
          request_id: string | null;
          store_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          actor_role?: string | null;
          actor_type: Database['public']['Enums']['actor_type'];
          changes?: Json | null;
          entity_id: string;
          entity_type: string;
          id?: never;
          occurred_at?: string;
          reason?: string | null;
          request_id?: string | null;
          store_id?: string | null;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          actor_role?: string | null;
          actor_type?: Database['public']['Enums']['actor_type'];
          changes?: Json | null;
          entity_id?: string;
          entity_type?: string;
          id?: never;
          occurred_at?: string;
          reason?: string | null;
          request_id?: string | null;
          store_id?: string | null;
        };
        Relationships: [];
      };
      brand_invites: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          brand_id: string;
          created_at: string;
          created_by: string | null;
          email: string;
          expires_at: string;
          id: string;
          revoked_at: string | null;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          brand_id: string;
          created_at?: string;
          created_by?: string | null;
          email: string;
          expires_at: string;
          id?: string;
          revoked_at?: string | null;
          token_hash: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          brand_id?: string;
          created_at?: string;
          created_by?: string | null;
          email?: string;
          expires_at?: string;
          id?: string;
          revoked_at?: string | null;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'brand_invites_accepted_by_fkey';
            columns: ['accepted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'brand_invites_brand_id_fkey';
            columns: ['brand_id'];
            isOneToOne: false;
            referencedRelation: 'brands';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'brand_invites_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      brands: {
        Row: {
          created_at: string;
          description: string;
          id: string;
          logo_url: string | null;
          name: string;
          owner_id: string | null;
          slug: string;
          status: Database['public']['Enums']['store_status'];
          status_reason: string | null;
          template_store_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          description?: string;
          id?: string;
          logo_url?: string | null;
          name: string;
          owner_id?: string | null;
          slug: string;
          status?: Database['public']['Enums']['store_status'];
          status_reason?: string | null;
          template_store_id?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          description?: string;
          id?: string;
          logo_url?: string | null;
          name?: string;
          owner_id?: string | null;
          slug?: string;
          status?: Database['public']['Enums']['store_status'];
          status_reason?: string | null;
          template_store_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'brands_owner_id_fkey';
            columns: ['owner_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'brands_template_store_id_fkey';
            columns: ['template_store_id'];
            isOneToOne: true;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      cancellation_policies: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          is_active: boolean;
          rules: NonNullable<Json>;
          store_id: string;
          summary: string;
          template: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_active?: boolean;
          rules: NonNullable<Json>;
          store_id: string;
          summary: string;
          template: string;
          version: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_active?: boolean;
          rules?: NonNullable<Json>;
          store_id?: string;
          summary?: string;
          template?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'cancellation_policies_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cancellation_policies_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      cart_handoffs: {
        Row: {
          chat_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          items: NonNullable<Json>;
          order_id: string | null;
          read_at: string | null;
          sender_phone: string | null;
          store_id: string;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          chat_id: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          items: NonNullable<Json>;
          order_id?: string | null;
          read_at?: string | null;
          sender_phone?: string | null;
          store_id: string;
          token_hash: string;
        };
        Update: {
          chat_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          items?: NonNullable<Json>;
          order_id?: string | null;
          read_at?: string | null;
          sender_phone?: string | null;
          store_id?: string;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'cart_handoffs_chat_id_fkey';
            columns: ['chat_id'];
            isOneToOne: false;
            referencedRelation: 'whatsapp_chats';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cart_handoffs_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      complaints: {
        Row: {
          acknowledged_at: string;
          body: string;
          created_at: string;
          decided_by: string | null;
          escalated_at: string | null;
          escalation_reason: string | null;
          id: string;
          kind: string;
          order_id: string | null;
          overdue_at: string | null;
          photo_upload_id: string | null;
          resolution: string | null;
          resolution_note: string | null;
          resolved_at: string | null;
          status: string;
          store_id: string | null;
          store_note: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          acknowledged_at?: string;
          body: string;
          created_at?: string;
          decided_by?: string | null;
          escalated_at?: string | null;
          escalation_reason?: string | null;
          id?: string;
          kind: string;
          order_id?: string | null;
          overdue_at?: string | null;
          photo_upload_id?: string | null;
          resolution?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          status: string;
          store_id?: string | null;
          store_note?: string | null;
          user_id: string;
        };
        Update: {
          acknowledged_at?: string;
          body?: string;
          created_at?: string;
          decided_by?: string | null;
          escalated_at?: string | null;
          escalation_reason?: string | null;
          id?: string;
          kind?: string;
          order_id?: string | null;
          overdue_at?: string | null;
          photo_upload_id?: string | null;
          resolution?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          status?: string;
          store_id?: string | null;
          store_note?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'complaints_decided_by_fkey';
            columns: ['decided_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'complaints_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'complaints_photo_upload_id_fkey';
            columns: ['photo_upload_id'];
            isOneToOne: false;
            referencedRelation: 'media_uploads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'complaints_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'complaints_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      database_environment: {
        Row: {
          name: string;
        };
        ComputedFields: never;
        Insert: {
          name: string;
        };
        Update: {
          name?: string;
        };
        Relationships: [];
      };
      domain_events: {
        Row: {
          actor: Json | null;
          aggregate_id: string;
          aggregate_type: string;
          id: string;
          occurred_at: string;
          payload: NonNullable<Json>;
          request_id: string | null;
          store_id: string | null;
          type: string;
        };
        ComputedFields: never;
        Insert: {
          actor?: Json | null;
          aggregate_id: string;
          aggregate_type: string;
          id?: string;
          occurred_at?: string;
          payload: NonNullable<Json>;
          request_id?: string | null;
          store_id?: string | null;
          type: string;
        };
        Update: {
          actor?: Json | null;
          aggregate_id?: string;
          aggregate_type?: string;
          id?: string;
          occurred_at?: string;
          payload?: NonNullable<Json>;
          request_id?: string | null;
          store_id?: string | null;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'domain_events_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      email_code_checks: {
        Row: {
          token_hash: string;
          until: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          token_hash: string;
          until: string;
          user_id: string;
        };
        Update: {
          token_hash?: string;
          until?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'email_code_checks_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_subscriptions: {
        Row: {
          event_type: string;
          queue_name: string;
        };
        ComputedFields: never;
        Insert: {
          event_type: string;
          queue_name: string;
        };
        Update: {
          event_type?: string;
          queue_name?: string;
        };
        Relationships: [];
      };
      fake_gateway_orders: {
        Row: {
          amount_paise: number;
          created_at: string;
          expires_at: string;
          fee_paise: number;
          id: string;
          notify_url: string;
          order_id: string;
          paid_at: string | null;
          refunds: NonNullable<Json>;
          return_url: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount_paise: number;
          created_at?: string;
          expires_at: string;
          fee_paise?: number;
          id?: string;
          notify_url: string;
          order_id: string;
          paid_at?: string | null;
          refunds?: NonNullable<Json>;
          return_url: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          amount_paise?: number;
          created_at?: string;
          expires_at?: string;
          fee_paise?: number;
          id?: string;
          notify_url?: string;
          order_id?: string;
          paid_at?: string | null;
          refunds?: NonNullable<Json>;
          return_url?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      favourite_stores: {
        Row: {
          created_at: string;
          store_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          store_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          store_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'favourite_stores_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'favourite_stores_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      feature_flags: {
        Row: {
          client_visible: boolean;
          description: string;
          enabled: boolean;
          key: string;
          rules: NonNullable<Json>;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          client_visible?: boolean;
          description: string;
          enabled?: boolean;
          key: string;
          rules?: NonNullable<Json>;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          client_visible?: boolean;
          description?: string;
          enabled?: boolean;
          key?: string;
          rules?: NonNullable<Json>;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'feature_flags_updated_by_fkey';
            columns: ['updated_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      item_ratings: {
        Row: {
          created_at: string;
          id: string;
          menu_item_id: string;
          order_item_id: string;
          rating: number;
          review_id: string;
          store_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          menu_item_id: string;
          order_item_id: string;
          rating: number;
          review_id: string;
          store_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          menu_item_id?: string;
          order_item_id?: string;
          rating?: number;
          review_id?: string;
          store_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'item_ratings_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'item_ratings_order_item_id_fkey';
            columns: ['order_item_id'];
            isOneToOne: true;
            referencedRelation: 'order_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'item_ratings_review_id_fkey';
            columns: ['review_id'];
            isOneToOne: false;
            referencedRelation: 'store_reviews';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'item_ratings_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'item_ratings_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      job_failures: {
        Row: {
          attempts: number;
          failed_at: string;
          id: number;
          last_error: string;
          message: NonNullable<Json>;
          queue_name: string;
          resolved_at: string | null;
          resolved_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          attempts: number;
          failed_at?: string;
          id?: never;
          last_error: string;
          message: NonNullable<Json>;
          queue_name: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
        };
        Update: {
          attempts?: number;
          failed_at?: string;
          id?: never;
          last_error?: string;
          message?: NonNullable<Json>;
          queue_name?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'job_failures_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      ledger_accounts: {
        Row: {
          id: string;
          store_id: string | null;
          type: Database['public']['Enums']['ledger_account_type'];
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          store_id?: string | null;
          type: Database['public']['Enums']['ledger_account_type'];
        };
        Update: {
          id?: string;
          store_id?: string | null;
          type?: Database['public']['Enums']['ledger_account_type'];
        };
        Relationships: [
          {
            foreignKeyName: 'ledger_accounts_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      ledger_entries: {
        Row: {
          account_id: string;
          amount_paise: number;
          direction: string;
          id: number;
          transaction_id: string;
        };
        ComputedFields: never;
        Insert: {
          account_id: string;
          amount_paise: number;
          direction: string;
          id?: never;
          transaction_id: string;
        };
        Update: {
          account_id?: string;
          amount_paise?: number;
          direction?: string;
          id?: never;
          transaction_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'ledger_entries_account_id_fkey';
            columns: ['account_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_accounts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'ledger_entries_account_id_fkey';
            columns: ['account_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_balances';
            referencedColumns: ['account_id'];
          },
          {
            foreignKeyName: 'ledger_entries_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'ledger_transactions';
            referencedColumns: ['id'];
          },
        ];
      };
      ledger_transactions: {
        Row: {
          external_ref: string | null;
          id: string;
          idempotency_key: string;
          kind: string;
          occurred_at: string;
          order_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          external_ref?: string | null;
          id?: string;
          idempotency_key: string;
          kind: string;
          occurred_at?: string;
          order_id?: string | null;
        };
        Update: {
          external_ref?: string | null;
          id?: string;
          idempotency_key?: string;
          kind?: string;
          occurred_at?: string;
          order_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'ledger_transactions_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      media_uploads: {
        Row: {
          byte_size: number;
          content_type: string;
          created_at: string;
          created_by: string | null;
          failure: string | null;
          id: string;
          original_key: string;
          processed_at: string | null;
          status: Database['public']['Enums']['media_upload_status'];
          store_id: string;
          variants: Json | null;
          visibility: Database['public']['Enums']['media_visibility'];
        };
        ComputedFields: never;
        Insert: {
          byte_size: number;
          content_type: string;
          created_at?: string;
          created_by?: string | null;
          failure?: string | null;
          id?: string;
          original_key: string;
          processed_at?: string | null;
          status?: Database['public']['Enums']['media_upload_status'];
          store_id: string;
          variants?: Json | null;
          visibility?: Database['public']['Enums']['media_visibility'];
        };
        Update: {
          byte_size?: number;
          content_type?: string;
          created_at?: string;
          created_by?: string | null;
          failure?: string | null;
          id?: string;
          original_key?: string;
          processed_at?: string | null;
          status?: Database['public']['Enums']['media_upload_status'];
          store_id?: string;
          variants?: Json | null;
          visibility?: Database['public']['Enums']['media_visibility'];
        };
        Relationships: [
          {
            foreignKeyName: 'media_uploads_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'media_uploads_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      menu_item_costs: {
        Row: {
          created_at: string;
          created_by: string | null;
          effective_from: string;
          id: string;
          menu_item_id: string;
          store_id: string;
          unit_cost_paise: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          effective_from: string;
          id?: string;
          menu_item_id: string;
          store_id: string;
          unit_cost_paise: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          effective_from?: string;
          id?: string;
          menu_item_id?: string;
          store_id?: string;
          unit_cost_paise?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'menu_item_costs_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'menu_item_costs_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'menu_item_costs_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      menu_item_modifier_groups: {
        Row: {
          group_id: string;
          menu_item_id: string;
          sort_order: number;
        };
        ComputedFields: never;
        Insert: {
          group_id: string;
          menu_item_id: string;
          sort_order?: number;
        };
        Update: {
          group_id?: string;
          menu_item_id?: string;
          sort_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'menu_item_modifier_groups_group_id_fkey';
            columns: ['group_id'];
            isOneToOne: false;
            referencedRelation: 'modifier_groups';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'menu_item_modifier_groups_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
        ];
      };
      menu_items: {
        Row: {
          archived_at: string | null;
          category: string;
          created_at: string | null;
          description: string;
          diet: Database['public']['Enums']['diet_marker'] | null;
          id: string;
          image_url: string | null;
          image_variants: Json | null;
          is_available: boolean;
          is_popular: boolean;
          name: string;
          prep_offset_minutes: number;
          price_paise: number;
          sort_order: number;
          stock_quantity: number | null;
          store_id: string;
          template_item_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          category?: string;
          created_at?: string | null;
          description: string;
          diet?: Database['public']['Enums']['diet_marker'] | null;
          id?: string;
          image_url?: string | null;
          image_variants?: Json | null;
          is_available?: boolean;
          is_popular?: boolean;
          name: string;
          prep_offset_minutes?: number;
          price_paise: number;
          sort_order?: number;
          stock_quantity?: number | null;
          store_id: string;
          template_item_id?: string | null;
        };
        Update: {
          archived_at?: string | null;
          category?: string;
          created_at?: string | null;
          description?: string;
          diet?: Database['public']['Enums']['diet_marker'] | null;
          id?: string;
          image_url?: string | null;
          image_variants?: Json | null;
          is_available?: boolean;
          is_popular?: boolean;
          name?: string;
          prep_offset_minutes?: number;
          price_paise?: number;
          sort_order?: number;
          stock_quantity?: number | null;
          store_id?: string;
          template_item_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'menu_items_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'menu_items_template_item_id_fkey';
            columns: ['template_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
        ];
      };
      modifier_groups: {
        Row: {
          archived_at: string | null;
          created_at: string;
          id: string;
          max_select: number;
          min_select: number;
          name: string;
          sort_order: number;
          store_id: string;
          template_group_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          id?: string;
          max_select?: number;
          min_select?: number;
          name: string;
          sort_order?: number;
          store_id: string;
          template_group_id?: string | null;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          id?: string;
          max_select?: number;
          min_select?: number;
          name?: string;
          sort_order?: number;
          store_id?: string;
          template_group_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'modifier_groups_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'modifier_groups_template_group_id_fkey';
            columns: ['template_group_id'];
            isOneToOne: false;
            referencedRelation: 'modifier_groups';
            referencedColumns: ['id'];
          },
        ];
      };
      modifier_option_costs: {
        Row: {
          created_at: string;
          created_by: string | null;
          effective_from: string;
          id: string;
          modifier_option_id: string;
          store_id: string;
          unit_cost_paise: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          effective_from: string;
          id?: string;
          modifier_option_id: string;
          store_id: string;
          unit_cost_paise: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          effective_from?: string;
          id?: string;
          modifier_option_id?: string;
          store_id?: string;
          unit_cost_paise?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'modifier_option_costs_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'modifier_option_costs_modifier_option_id_fkey';
            columns: ['modifier_option_id'];
            isOneToOne: false;
            referencedRelation: 'modifier_options';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'modifier_option_costs_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      modifier_options: {
        Row: {
          archived_at: string | null;
          group_id: string;
          id: string;
          is_available: boolean;
          is_default: boolean;
          name: string;
          price_delta_paise: number;
          sort_order: number;
          template_option_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          group_id: string;
          id?: string;
          is_available?: boolean;
          is_default?: boolean;
          name: string;
          price_delta_paise?: number;
          sort_order?: number;
          template_option_id?: string | null;
        };
        Update: {
          archived_at?: string | null;
          group_id?: string;
          id?: string;
          is_available?: boolean;
          is_default?: boolean;
          name?: string;
          price_delta_paise?: number;
          sort_order?: number;
          template_option_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'modifier_options_group_id_fkey';
            columns: ['group_id'];
            isOneToOne: false;
            referencedRelation: 'modifier_groups';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'modifier_options_template_option_id_fkey';
            columns: ['template_option_id'];
            isOneToOne: false;
            referencedRelation: 'modifier_options';
            referencedColumns: ['id'];
          },
        ];
      };
      notifications: {
        Row: {
          body: string;
          created_at: string;
          data: NonNullable<Json>;
          event_id: string;
          id: string;
          read_at: string | null;
          store_id: string | null;
          title: string;
          type: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          created_at?: string;
          data?: NonNullable<Json>;
          event_id: string;
          id?: string;
          read_at?: string | null;
          store_id?: string | null;
          title: string;
          type: string;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          data?: NonNullable<Json>;
          event_id?: string;
          id?: string;
          read_at?: string | null;
          store_id?: string | null;
          title?: string;
          type?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notifications_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'notifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      order_item_modifiers: {
        Row: {
          group_name: string;
          id: string;
          modifier_option_id: string | null;
          option_name: string;
          order_item_id: string;
          position: number;
          price_delta_paise: number;
        };
        ComputedFields: never;
        Insert: {
          group_name: string;
          id?: string;
          modifier_option_id?: string | null;
          option_name: string;
          order_item_id: string;
          position?: number;
          price_delta_paise: number;
        };
        Update: {
          group_name?: string;
          id?: string;
          modifier_option_id?: string | null;
          option_name?: string;
          order_item_id?: string;
          position?: number;
          price_delta_paise?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'order_item_modifiers_modifier_option_id_fkey';
            columns: ['modifier_option_id'];
            isOneToOne: false;
            referencedRelation: 'modifier_options';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_item_modifiers_order_item_id_fkey';
            columns: ['order_item_id'];
            isOneToOne: false;
            referencedRelation: 'order_items';
            referencedColumns: ['id'];
          },
        ];
      };
      order_items: {
        Row: {
          base_unit_price_paise: number | null;
          category: string;
          id: string;
          image_url: string | null;
          line_number: number;
          line_total_paise: number;
          menu_item_id: string;
          name: string;
          note: string | null;
          order_id: string;
          quantity: number;
          requested_modifier_option_ids: string[];
          reserved_quantity: number;
          unit_price_paise: number;
        };
        ComputedFields: never;
        Insert: {
          base_unit_price_paise?: number | null;
          category: string;
          id?: string;
          image_url?: string | null;
          line_number: number;
          line_total_paise: number;
          menu_item_id: string;
          name: string;
          note?: string | null;
          order_id: string;
          quantity: number;
          requested_modifier_option_ids?: string[];
          reserved_quantity: number;
          unit_price_paise: number;
        };
        Update: {
          base_unit_price_paise?: number | null;
          category?: string;
          id?: string;
          image_url?: string | null;
          line_number?: number;
          line_total_paise?: number;
          menu_item_id?: string;
          name?: string;
          note?: string | null;
          order_id?: string;
          quantity?: number;
          requested_modifier_option_ids?: string[];
          reserved_quantity?: number;
          unit_price_paise?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'order_items_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      order_window_items: {
        Row: {
          fixed_modifier_option_ids: string[];
          max_qty: number | null;
          menu_item_id: string;
          window_id: string;
        };
        ComputedFields: never;
        Insert: {
          fixed_modifier_option_ids?: string[];
          max_qty?: number | null;
          menu_item_id: string;
          window_id: string;
        };
        Update: {
          fixed_modifier_option_ids?: string[];
          max_qty?: number | null;
          menu_item_id?: string;
          window_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'order_window_items_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_window_items_window_id_fkey';
            columns: ['window_id'];
            isOneToOne: false;
            referencedRelation: 'order_windows';
            referencedColumns: ['id'];
          },
        ];
      };
      order_window_runs: {
        Row: {
          cancel_until: string | null;
          changed_at: string | null;
          closed_at: string | null;
          cutoff_at: string;
          id: string;
          occurrence_on: string;
          opens_at: string;
          pickup_from: string;
          pickup_on: string;
          pickup_until: string;
          reminded_at: string | null;
          skipped: boolean;
          store_id: string;
          window_id: string;
        };
        ComputedFields: never;
        Insert: {
          cancel_until?: string | null;
          changed_at?: string | null;
          closed_at?: string | null;
          cutoff_at: string;
          id?: string;
          occurrence_on: string;
          opens_at: string;
          pickup_from: string;
          pickup_on: string;
          pickup_until: string;
          reminded_at?: string | null;
          skipped?: boolean;
          store_id: string;
          window_id: string;
        };
        Update: {
          cancel_until?: string | null;
          changed_at?: string | null;
          closed_at?: string | null;
          cutoff_at?: string;
          id?: string;
          occurrence_on?: string;
          opens_at?: string;
          pickup_from?: string;
          pickup_on?: string;
          pickup_until?: string;
          reminded_at?: string | null;
          skipped?: boolean;
          store_id?: string;
          window_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'order_window_runs_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_window_runs_window_id_fkey';
            columns: ['window_id'];
            isOneToOne: false;
            referencedRelation: 'order_windows';
            referencedColumns: ['id'];
          },
        ];
      };
      order_windows: {
        Row: {
          allow_modifiers: boolean;
          allow_notes: boolean;
          created_at: string;
          cutoff_at: string;
          cutoff_days_before: number;
          deleted_at: string | null;
          id: string;
          max_orders: number | null;
          name: string;
          once_on: string | null;
          opens_at: string | null;
          opens_days_before: number;
          pickup_from: string;
          pickup_until: string;
          repeat_weekdays: number[];
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          allow_modifiers?: boolean;
          allow_notes?: boolean;
          created_at?: string;
          cutoff_at: string;
          cutoff_days_before?: number;
          deleted_at?: string | null;
          id?: string;
          max_orders?: number | null;
          name: string;
          once_on?: string | null;
          opens_at?: string | null;
          opens_days_before?: number;
          pickup_from: string;
          pickup_until: string;
          repeat_weekdays?: number[];
          store_id: string;
        };
        Update: {
          allow_modifiers?: boolean;
          allow_notes?: boolean;
          created_at?: string;
          cutoff_at?: string;
          cutoff_days_before?: number;
          deleted_at?: string | null;
          id?: string;
          max_orders?: number | null;
          name?: string;
          once_on?: string | null;
          opens_at?: string | null;
          opens_days_before?: number;
          pickup_from?: string;
          pickup_until?: string;
          repeat_weekdays?: number[];
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'order_windows_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      orders: {
        Row: {
          acceptance_deadline: string | null;
          accepted_at: string | null;
          business_date: string | null;
          cancellation_policy_id: string | null;
          commission_bps: number | null;
          created_at: string;
          customer_name: string;
          customer_phone: string | null;
          estimated_ready_at: string;
          hold_expires_at: string | null;
          id: string;
          idempotency_key: string | null;
          note: string | null;
          order_number: number;
          paid_at: string | null;
          payment_status: Database['public']['Enums']['payment_status'];
          pickup_deadline: string | null;
          pickup_failed_attempts: number;
          pickup_from: string | null;
          pickup_method: string | null;
          pickup_token: string | null;
          pickup_until: string | null;
          pickup_verified_at: string | null;
          policy_snapshot: Json | null;
          promised_ready_at: string | null;
          ready_at: string | null;
          settled_at: string | null;
          sla_breached_at: string | null;
          sla_deadline: string | null;
          status: Database['public']['Enums']['order_status'];
          status_note: string | null;
          status_reason: string | null;
          store_id: string;
          store_name: string;
          total_paise: number;
          updated_at: string;
          user_id: string;
          window_run_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          acceptance_deadline?: string | null;
          accepted_at?: string | null;
          business_date?: string | null;
          cancellation_policy_id?: string | null;
          commission_bps?: number | null;
          created_at?: string;
          customer_name: string;
          customer_phone?: string | null;
          estimated_ready_at: string;
          hold_expires_at?: string | null;
          id?: string;
          idempotency_key?: string | null;
          note?: string | null;
          order_number?: never;
          paid_at?: string | null;
          payment_status?: Database['public']['Enums']['payment_status'];
          pickup_deadline?: string | null;
          pickup_failed_attempts?: number;
          pickup_from?: string | null;
          pickup_method?: string | null;
          pickup_token?: string | null;
          pickup_until?: string | null;
          pickup_verified_at?: string | null;
          policy_snapshot?: Json | null;
          promised_ready_at?: string | null;
          ready_at?: string | null;
          settled_at?: string | null;
          sla_breached_at?: string | null;
          sla_deadline?: string | null;
          status?: Database['public']['Enums']['order_status'];
          status_note?: string | null;
          status_reason?: string | null;
          store_id: string;
          store_name: string;
          total_paise: number;
          updated_at?: string;
          user_id: string;
          window_run_id?: string | null;
        };
        Update: {
          acceptance_deadline?: string | null;
          accepted_at?: string | null;
          business_date?: string | null;
          cancellation_policy_id?: string | null;
          commission_bps?: number | null;
          created_at?: string;
          customer_name?: string;
          customer_phone?: string | null;
          estimated_ready_at?: string;
          hold_expires_at?: string | null;
          id?: string;
          idempotency_key?: string | null;
          note?: string | null;
          order_number?: never;
          paid_at?: string | null;
          payment_status?: Database['public']['Enums']['payment_status'];
          pickup_deadline?: string | null;
          pickup_failed_attempts?: number;
          pickup_from?: string | null;
          pickup_method?: string | null;
          pickup_token?: string | null;
          pickup_until?: string | null;
          pickup_verified_at?: string | null;
          policy_snapshot?: Json | null;
          promised_ready_at?: string | null;
          ready_at?: string | null;
          settled_at?: string | null;
          sla_breached_at?: string | null;
          sla_deadline?: string | null;
          status?: Database['public']['Enums']['order_status'];
          status_note?: string | null;
          status_reason?: string | null;
          store_id?: string;
          store_name?: string;
          total_paise?: number;
          updated_at?: string;
          user_id?: string;
          window_run_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'orders_cancellation_policy_id_fkey';
            columns: ['cancellation_policy_id'];
            isOneToOne: false;
            referencedRelation: 'cancellation_policies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_window_run_id_fkey';
            columns: ['window_run_id'];
            isOneToOne: false;
            referencedRelation: 'order_window_runs';
            referencedColumns: ['id'];
          },
        ];
      };
      payment_events: {
        Row: {
          gateway_order_id: string;
          id: string;
          kind: string;
          outcome: string | null;
          payload: NonNullable<Json>;
          processed_at: string | null;
          provider: string;
          provider_event_id: string;
          received_at: string;
        };
        ComputedFields: never;
        Insert: {
          gateway_order_id: string;
          id?: string;
          kind: string;
          outcome?: string | null;
          payload: NonNullable<Json>;
          processed_at?: string | null;
          provider: string;
          provider_event_id: string;
          received_at?: string;
        };
        Update: {
          gateway_order_id?: string;
          id?: string;
          kind?: string;
          outcome?: string | null;
          payload?: NonNullable<Json>;
          processed_at?: string | null;
          provider?: string;
          provider_event_id?: string;
          received_at?: string;
        };
        Relationships: [];
      };
      payments: {
        Row: {
          amount_paise: number;
          created_at: string;
          gateway_order_id: string;
          id: string;
          method: string | null;
          order_id: string;
          paid_at: string | null;
          provider: string;
          refunded_paise: number;
          state: Database['public']['Enums']['payment_state'];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount_paise: number;
          created_at?: string;
          gateway_order_id: string;
          id?: string;
          method?: string | null;
          order_id: string;
          paid_at?: string | null;
          provider: string;
          refunded_paise?: number;
          state?: Database['public']['Enums']['payment_state'];
          updated_at?: string;
        };
        Update: {
          amount_paise?: number;
          created_at?: string;
          gateway_order_id?: string;
          id?: string;
          method?: string | null;
          order_id?: string;
          paid_at?: string | null;
          provider?: string;
          refunded_paise?: number;
          state?: Database['public']['Enums']['payment_state'];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'payments_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: true;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      phone_code_sends: {
        Row: {
          id: number;
          phone_hash: string;
          sent_at: string;
          user_id: string;
          webhook_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          id?: never;
          phone_hash: string;
          sent_at: string;
          user_id: string;
          webhook_id?: string | null;
        };
        Update: {
          id?: never;
          phone_hash?: string;
          sent_at?: string;
          user_id?: string;
          webhook_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'phone_code_sends_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      process_heartbeats: {
        Row: {
          capabilities: string[];
          process: string;
          seen_at: string;
          version: string;
        };
        ComputedFields: never;
        Insert: {
          capabilities?: string[];
          process: string;
          seen_at?: string;
          version: string;
        };
        Update: {
          capabilities?: string[];
          process?: string;
          seen_at?: string;
          version?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          created_at: string;
          deleted_at: string | null;
          email: string;
          email_verified_at: string | null;
          id: string;
          name: string;
          phone: string | null;
          phone_verified_at: string | null;
          role: Database['public']['Enums']['user_role'];
          sessions_revoked_at: string | null;
          whatsapp_id: string | null;
          whatsapp_opt_in_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          deleted_at?: string | null;
          email: string;
          email_verified_at?: string | null;
          id: string;
          name: string;
          phone?: string | null;
          phone_verified_at?: string | null;
          role?: Database['public']['Enums']['user_role'];
          sessions_revoked_at?: string | null;
          whatsapp_id?: string | null;
          whatsapp_opt_in_at?: string | null;
        };
        Update: {
          created_at?: string;
          deleted_at?: string | null;
          email?: string;
          email_verified_at?: string | null;
          id?: string;
          name?: string;
          phone?: string | null;
          phone_verified_at?: string | null;
          role?: Database['public']['Enums']['user_role'];
          sessions_revoked_at?: string | null;
          whatsapp_id?: string | null;
          whatsapp_opt_in_at?: string | null;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          id: string;
          last_seen_at: string;
          p256dh: string;
          revoked_at: string | null;
          user_agent: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          last_seen_at?: string;
          p256dh: string;
          revoked_at?: string | null;
          user_agent?: string | null;
          user_id: string;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          last_seen_at?: string;
          p256dh?: string;
          revoked_at?: string | null;
          user_agent?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'push_subscriptions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      rating_aggregates: {
        Row: {
          entity_id: string;
          entity_type: string;
          rating_count: number;
          rating_sum: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          entity_id: string;
          entity_type: string;
          rating_count: number;
          rating_sum: number;
          updated_at?: string;
        };
        Update: {
          entity_id?: string;
          entity_type?: string;
          rating_count?: number;
          rating_sum?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      recon_exceptions: {
        Row: {
          created_at: string;
          detail: NonNullable<Json>;
          id: string;
          key: string;
          kind: string;
          order_id: string | null;
          provider: string | null;
          resolution_note: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          run_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          detail?: NonNullable<Json>;
          id?: string;
          key: string;
          kind: string;
          order_id?: string | null;
          provider?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          run_id?: string | null;
        };
        Update: {
          created_at?: string;
          detail?: NonNullable<Json>;
          id?: string;
          key?: string;
          kind?: string;
          order_id?: string | null;
          provider?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          run_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'recon_exceptions_resolved_by_fkey';
            columns: ['resolved_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'recon_exceptions_run_id_fkey';
            columns: ['run_id'];
            isOneToOne: false;
            referencedRelation: 'recon_runs';
            referencedColumns: ['id'];
          },
        ];
      };
      recon_items: {
        Row: {
          fee_paise: number;
          gateway_order_id: string | null;
          id: number;
          kind: string;
          order_id: string | null;
          our_amount_paise: number | null;
          our_state: string | null;
          refund_id: string | null;
          run_id: string;
          status: string;
          their_amount_paise: number | null;
        };
        ComputedFields: never;
        Insert: {
          fee_paise?: number;
          gateway_order_id?: string | null;
          id?: never;
          kind: string;
          order_id?: string | null;
          our_amount_paise?: number | null;
          our_state?: string | null;
          refund_id?: string | null;
          run_id: string;
          status: string;
          their_amount_paise?: number | null;
        };
        Update: {
          fee_paise?: number;
          gateway_order_id?: string | null;
          id?: never;
          kind?: string;
          order_id?: string | null;
          our_amount_paise?: number | null;
          our_state?: string | null;
          refund_id?: string | null;
          run_id?: string;
          status?: string;
          their_amount_paise?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'recon_items_run_id_fkey';
            columns: ['run_id'];
            isOneToOne: false;
            referencedRelation: 'recon_runs';
            referencedColumns: ['id'];
          },
        ];
      };
      recon_runs: {
        Row: {
          created_at: string;
          day: string;
          fee_paise: number;
          id: string;
          matched_count: number;
          mismatch_count: number;
          provider: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          day: string;
          fee_paise?: number;
          id?: string;
          matched_count?: number;
          mismatch_count?: number;
          provider: string;
        };
        Update: {
          created_at?: string;
          day?: string;
          fee_paise?: number;
          id?: string;
          matched_count?: number;
          mismatch_count?: number;
          provider?: string;
        };
        Relationships: [];
      };
      refunds: {
        Row: {
          amount_paise: number;
          attempts: number;
          created_at: string;
          gateway_refund_id: string | null;
          id: string;
          last_error: string | null;
          order_id: string;
          payment_id: string;
          processed_at: string | null;
          reason: Database['public']['Enums']['refund_reason'];
          requested_by: Json | null;
          state: Database['public']['Enums']['refund_state'];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount_paise: number;
          attempts?: number;
          created_at?: string;
          gateway_refund_id?: string | null;
          id?: string;
          last_error?: string | null;
          order_id: string;
          payment_id: string;
          processed_at?: string | null;
          reason: Database['public']['Enums']['refund_reason'];
          requested_by?: Json | null;
          state?: Database['public']['Enums']['refund_state'];
          updated_at?: string;
        };
        Update: {
          amount_paise?: number;
          attempts?: number;
          created_at?: string;
          gateway_refund_id?: string | null;
          id?: string;
          last_error?: string | null;
          order_id?: string;
          payment_id?: string;
          processed_at?: string | null;
          reason?: Database['public']['Enums']['refund_reason'];
          requested_by?: Json | null;
          state?: Database['public']['Enums']['refund_state'];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'refunds_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'refunds_payment_id_fkey';
            columns: ['payment_id'];
            isOneToOne: false;
            referencedRelation: 'payments';
            referencedColumns: ['id'];
          },
        ];
      };
      review_blocked_words: {
        Row: {
          word: string;
        };
        ComputedFields: never;
        Insert: {
          word: string;
        };
        Update: {
          word?: string;
        };
        Relationships: [];
      };
      session_activity: {
        Row: {
          last_seen_at: string;
          session_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          last_seen_at: string;
          session_id: string;
          user_id: string;
        };
        Update: {
          last_seen_at?: string;
          session_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'session_activity_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      site_settings: {
        Row: {
          client_error_sample_percent: number;
          complaint_review_limit: number;
          complaint_window_hours: number;
          customer_order_history_limit: number;
          default_commission_bps: number;
          discovery_radius_km: number;
          grievance_officer_designation: string;
          grievance_officer_email: string;
          grievance_officer_name: string;
          grievance_officer_phone: string;
          hold_ttl_seconds: number;
          id: boolean;
          max_active_announcements: number;
          max_banner_slides: number;
          max_cancellation_fee_percent: number;
          max_favourite_stores: number;
          max_lines_per_order: number;
          max_pending_checkouts: number;
          min_client_version: string;
          new_item_days: number;
          order_poll_ms: number;
          order_window_horizon_weeks: number;
          orders_poll_ms: number;
          pickup_reminder_minutes: number;
          rating_min_count: number;
          rating_prior_mean: number;
          rating_prior_weight: number;
          review_window_days: number;
          seller_address: string;
          seller_legal_name: string;
          staff_board_poll_ms: number;
          standard_cancel_minutes: number;
          store_rank_weight_distance: number;
          store_rank_weight_popularity: number;
          store_rank_weight_rating: number;
          support_email: string;
          trending_min_orders: number;
          trending_window_minutes: number;
          updated_at: string;
          updated_by: string | null;
          usuals_half_life_days: number;
          usuals_min_orders: number;
          whatsapp_monthly_template_cap: number;
        };
        ComputedFields: never;
        Insert: {
          client_error_sample_percent?: number;
          complaint_review_limit?: number;
          complaint_window_hours?: number;
          customer_order_history_limit?: number;
          default_commission_bps?: number;
          discovery_radius_km?: number;
          grievance_officer_designation?: string;
          grievance_officer_email?: string;
          grievance_officer_name?: string;
          grievance_officer_phone?: string;
          hold_ttl_seconds?: number;
          id?: boolean;
          max_active_announcements?: number;
          max_banner_slides?: number;
          max_cancellation_fee_percent?: number;
          max_favourite_stores?: number;
          max_lines_per_order?: number;
          max_pending_checkouts?: number;
          min_client_version?: string;
          new_item_days?: number;
          order_poll_ms?: number;
          order_window_horizon_weeks?: number;
          orders_poll_ms?: number;
          pickup_reminder_minutes?: number;
          rating_min_count?: number;
          rating_prior_mean?: number;
          rating_prior_weight?: number;
          review_window_days?: number;
          seller_address?: string;
          seller_legal_name?: string;
          staff_board_poll_ms?: number;
          standard_cancel_minutes?: number;
          store_rank_weight_distance?: number;
          store_rank_weight_popularity?: number;
          store_rank_weight_rating?: number;
          support_email?: string;
          trending_min_orders?: number;
          trending_window_minutes?: number;
          updated_at?: string;
          updated_by?: string | null;
          usuals_half_life_days?: number;
          usuals_min_orders?: number;
          whatsapp_monthly_template_cap?: number;
        };
        Update: {
          client_error_sample_percent?: number;
          complaint_review_limit?: number;
          complaint_window_hours?: number;
          customer_order_history_limit?: number;
          default_commission_bps?: number;
          discovery_radius_km?: number;
          grievance_officer_designation?: string;
          grievance_officer_email?: string;
          grievance_officer_name?: string;
          grievance_officer_phone?: string;
          hold_ttl_seconds?: number;
          id?: boolean;
          max_active_announcements?: number;
          max_banner_slides?: number;
          max_cancellation_fee_percent?: number;
          max_favourite_stores?: number;
          max_lines_per_order?: number;
          max_pending_checkouts?: number;
          min_client_version?: string;
          new_item_days?: number;
          order_poll_ms?: number;
          order_window_horizon_weeks?: number;
          orders_poll_ms?: number;
          pickup_reminder_minutes?: number;
          rating_min_count?: number;
          rating_prior_mean?: number;
          rating_prior_weight?: number;
          review_window_days?: number;
          seller_address?: string;
          seller_legal_name?: string;
          staff_board_poll_ms?: number;
          standard_cancel_minutes?: number;
          store_rank_weight_distance?: number;
          store_rank_weight_popularity?: number;
          store_rank_weight_rating?: number;
          support_email?: string;
          trending_min_orders?: number;
          trending_window_minutes?: number;
          updated_at?: string;
          updated_by?: string | null;
          usuals_half_life_days?: number;
          usuals_min_orders?: number;
          whatsapp_monthly_template_cap?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'site_settings_updated_by_fkey';
            columns: ['updated_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      stock_movements: {
        Row: {
          actor_id: string | null;
          created_at: string;
          delta: number | null;
          id: number;
          menu_item_id: string;
          reason: Database['public']['Enums']['stock_reason'];
          resulting_quantity: number | null;
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          created_at?: string;
          delta?: number | null;
          id?: never;
          menu_item_id: string;
          reason: Database['public']['Enums']['stock_reason'];
          resulting_quantity?: number | null;
          store_id: string;
        };
        Update: {
          actor_id?: string | null;
          created_at?: string;
          delta?: number | null;
          id?: never;
          menu_item_id?: string;
          reason?: Database['public']['Enums']['stock_reason'];
          resulting_quantity?: number | null;
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'stock_movements_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'stock_movements_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'stock_movements_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      store_expenses: {
        Row: {
          amount_paise: number;
          category: Database['public']['Enums']['expense_category'];
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          id: string;
          incurred_on: string;
          note: string | null;
          recurrence: string;
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount_paise: number;
          category: Database['public']['Enums']['expense_category'];
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          incurred_on: string;
          note?: string | null;
          recurrence?: string;
          store_id: string;
        };
        Update: {
          amount_paise?: number;
          category?: Database['public']['Enums']['expense_category'];
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          incurred_on?: string;
          note?: string | null;
          recurrence?: string;
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'store_expenses_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_expenses_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      store_hours: {
        Row: {
          closes_at: string;
          created_at: string;
          day_of_week: number;
          id: string;
          opens_at: string;
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          closes_at: string;
          created_at?: string;
          day_of_week: number;
          id?: string;
          opens_at: string;
          store_id: string;
        };
        Update: {
          closes_at?: string;
          created_at?: string;
          day_of_week?: number;
          id?: string;
          opens_at?: string;
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'store_hours_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      store_invites: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          created_at: string;
          created_by: string | null;
          email: string;
          expires_at: string;
          id: string;
          revoked_at: string | null;
          role: Database['public']['Enums']['store_role'];
          store_id: string;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          created_by?: string | null;
          email: string;
          expires_at: string;
          id?: string;
          revoked_at?: string | null;
          role: Database['public']['Enums']['store_role'];
          store_id: string;
          token_hash: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          created_by?: string | null;
          email?: string;
          expires_at?: string;
          id?: string;
          revoked_at?: string | null;
          role?: Database['public']['Enums']['store_role'];
          store_id?: string;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'store_invites_accepted_by_fkey';
            columns: ['accepted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_invites_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_invites_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      store_memberships: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          role: Database['public']['Enums']['store_role'];
          store_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          role: Database['public']['Enums']['store_role'];
          store_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          role?: Database['public']['Enums']['store_role'];
          store_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'store_memberships_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_memberships_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_memberships_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      store_reviews: {
        Row: {
          comment: string | null;
          created_at: string;
          id: string;
          moderated_at: string | null;
          moderated_by: string | null;
          moderated_reason: string | null;
          order_id: string;
          rating: number;
          reported_at: string | null;
          reported_by: string | null;
          reported_reason: string | null;
          status: string;
          store_id: string;
          tags: string[];
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          comment?: string | null;
          created_at?: string;
          id?: string;
          moderated_at?: string | null;
          moderated_by?: string | null;
          moderated_reason?: string | null;
          order_id: string;
          rating: number;
          reported_at?: string | null;
          reported_by?: string | null;
          reported_reason?: string | null;
          status?: string;
          store_id: string;
          tags?: string[];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          comment?: string | null;
          created_at?: string;
          id?: string;
          moderated_at?: string | null;
          moderated_by?: string | null;
          moderated_reason?: string | null;
          order_id?: string;
          rating?: number;
          reported_at?: string | null;
          reported_by?: string | null;
          reported_reason?: string | null;
          status?: string;
          store_id?: string;
          tags?: string[];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'store_reviews_moderated_by_fkey';
            columns: ['moderated_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_reviews_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: true;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_reviews_reported_by_fkey';
            columns: ['reported_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_reviews_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'store_reviews_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      store_schedule_exceptions: {
        Row: {
          closes_at: string | null;
          created_at: string;
          ends_on: string;
          id: string;
          kind: Database['public']['Enums']['schedule_exception_kind'];
          label: string;
          opens_at: string | null;
          starts_on: string;
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          closes_at?: string | null;
          created_at?: string;
          ends_on: string;
          id?: string;
          kind: Database['public']['Enums']['schedule_exception_kind'];
          label: string;
          opens_at?: string | null;
          starts_on: string;
          store_id: string;
        };
        Update: {
          closes_at?: string | null;
          created_at?: string;
          ends_on?: string;
          id?: string;
          kind?: Database['public']['Enums']['schedule_exception_kind'];
          label?: string;
          opens_at?: string | null;
          starts_on?: string;
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'store_schedule_exceptions_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      store_token_counters: {
        Row: {
          business_date: string;
          last_value: number;
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          business_date: string;
          last_value?: number;
          store_id: string;
        };
        Update: {
          business_date?: string;
          last_value?: number;
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'store_token_counters_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      stores: {
        Row: {
          acceptance_mode: Database['public']['Enums']['acceptance_mode'];
          acceptance_timeout_seconds: number;
          accepting_orders: boolean;
          address_line: string | null;
          allow_order_notes: boolean;
          area: string | null;
          banner_auto_off: string[];
          brand_id: string;
          commission_bps: number | null;
          contact_phone: string | null;
          created_at: string;
          description: string;
          eta_base_minutes: number;
          eta_buffer_minutes: number;
          eta_extra_item_minutes: number;
          eta_max_minutes: number;
          eta_parallel_orders: number;
          eta_queue_minutes: number;
          id: string;
          image_url: string | null;
          is_open: boolean;
          is_template: boolean;
          last_order_minutes_before_close: number;
          latitude: number | null;
          longitude: number | null;
          low_stock_threshold: number;
          max_quantity_per_item: number;
          name: string;
          pause_reason: string | null;
          paused_by: string | null;
          paused_until: string | null;
          pickup_window_minutes: number;
          prep_group_minutes: number;
          prep_time_max_minutes: number;
          prep_time_min_minutes: number;
          sla_buffer_minutes: number;
          slug: string;
          staff_can_edit_stock: boolean;
          staff_order_list_limit: number;
          status: Database['public']['Enums']['store_status'];
          status_changed_at: string | null;
          status_changed_by: string | null;
          status_reason: string | null;
          support_whatsapp_number: string | null;
          tagline: string;
          tags: string[];
          timezone: string;
          token_prefix: string;
          updated_at: string;
          whatsapp_inbox_enabled: boolean;
          whatsapp_number: string | null;
          whatsapp_phone_number_id: string | null;
          whatsapp_shared: boolean;
          whatsapp_status: string;
        };
        ComputedFields: never;
        Insert: {
          acceptance_mode?: Database['public']['Enums']['acceptance_mode'];
          acceptance_timeout_seconds?: number;
          accepting_orders?: boolean;
          address_line?: string | null;
          allow_order_notes?: boolean;
          area?: string | null;
          banner_auto_off?: string[];
          brand_id: string;
          commission_bps?: number | null;
          contact_phone?: string | null;
          created_at?: string;
          description: string;
          eta_base_minutes?: number;
          eta_buffer_minutes?: number;
          eta_extra_item_minutes?: number;
          eta_max_minutes?: number;
          eta_parallel_orders?: number;
          eta_queue_minutes?: number;
          id?: string;
          image_url?: string | null;
          is_open?: boolean;
          is_template?: boolean;
          last_order_minutes_before_close?: number;
          latitude?: number | null;
          longitude?: number | null;
          low_stock_threshold?: number;
          max_quantity_per_item?: number;
          name: string;
          pause_reason?: string | null;
          paused_by?: string | null;
          paused_until?: string | null;
          pickup_window_minutes?: number;
          prep_group_minutes?: number;
          prep_time_max_minutes?: number;
          prep_time_min_minutes?: number;
          sla_buffer_minutes?: number;
          slug: string;
          staff_can_edit_stock?: boolean;
          staff_order_list_limit?: number;
          status?: Database['public']['Enums']['store_status'];
          status_changed_at?: string | null;
          status_changed_by?: string | null;
          status_reason?: string | null;
          support_whatsapp_number?: string | null;
          tagline: string;
          tags?: string[];
          timezone?: string;
          token_prefix?: string;
          updated_at?: string;
          whatsapp_inbox_enabled?: boolean;
          whatsapp_number?: string | null;
          whatsapp_phone_number_id?: string | null;
          whatsapp_shared?: boolean;
          whatsapp_status?: string;
        };
        Update: {
          acceptance_mode?: Database['public']['Enums']['acceptance_mode'];
          acceptance_timeout_seconds?: number;
          accepting_orders?: boolean;
          address_line?: string | null;
          allow_order_notes?: boolean;
          area?: string | null;
          banner_auto_off?: string[];
          brand_id?: string;
          commission_bps?: number | null;
          contact_phone?: string | null;
          created_at?: string;
          description?: string;
          eta_base_minutes?: number;
          eta_buffer_minutes?: number;
          eta_extra_item_minutes?: number;
          eta_max_minutes?: number;
          eta_parallel_orders?: number;
          eta_queue_minutes?: number;
          id?: string;
          image_url?: string | null;
          is_open?: boolean;
          is_template?: boolean;
          last_order_minutes_before_close?: number;
          latitude?: number | null;
          longitude?: number | null;
          low_stock_threshold?: number;
          max_quantity_per_item?: number;
          name?: string;
          pause_reason?: string | null;
          paused_by?: string | null;
          paused_until?: string | null;
          pickup_window_minutes?: number;
          prep_group_minutes?: number;
          prep_time_max_minutes?: number;
          prep_time_min_minutes?: number;
          sla_buffer_minutes?: number;
          slug?: string;
          staff_can_edit_stock?: boolean;
          staff_order_list_limit?: number;
          status?: Database['public']['Enums']['store_status'];
          status_changed_at?: string | null;
          status_changed_by?: string | null;
          status_reason?: string | null;
          support_whatsapp_number?: string | null;
          tagline?: string;
          tags?: string[];
          timezone?: string;
          token_prefix?: string;
          updated_at?: string;
          whatsapp_inbox_enabled?: boolean;
          whatsapp_number?: string | null;
          whatsapp_phone_number_id?: string | null;
          whatsapp_shared?: boolean;
          whatsapp_status?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'stores_brand_id_fkey';
            columns: ['brand_id'];
            isOneToOne: false;
            referencedRelation: 'brands';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'stores_paused_by_fkey';
            columns: ['paused_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'stores_status_changed_by_fkey';
            columns: ['status_changed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      whatsapp_chats: {
        Row: {
          cart: NonNullable<Json>;
          created_at: string;
          customer_name: string | null;
          handed_over_at: string | null;
          id: string;
          last_inbound_at: string;
          last_staff_reply_at: string | null;
          mode: string;
          order_id: string | null;
          state: NonNullable<Json>;
          store_id: string;
          version: number;
          wa_id: string;
        };
        ComputedFields: never;
        Insert: {
          cart?: NonNullable<Json>;
          created_at?: string;
          customer_name?: string | null;
          handed_over_at?: string | null;
          id?: string;
          last_inbound_at?: string;
          last_staff_reply_at?: string | null;
          mode?: string;
          order_id?: string | null;
          state?: NonNullable<Json>;
          store_id: string;
          version?: number;
          wa_id: string;
        };
        Update: {
          cart?: NonNullable<Json>;
          created_at?: string;
          customer_name?: string | null;
          handed_over_at?: string | null;
          id?: string;
          last_inbound_at?: string;
          last_staff_reply_at?: string | null;
          mode?: string;
          order_id?: string | null;
          state?: NonNullable<Json>;
          store_id?: string;
          version?: number;
          wa_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'whatsapp_chats_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      whatsapp_events: {
        Row: {
          body: string | null;
          handled_at: string | null;
          id: string;
          media_id: string | null;
          media_mime: string | null;
          message_id: string;
          phone_number_id: string;
          received_at: string;
          sender_name: string | null;
          sender_phone: string | null;
          sent_at: string | null;
          store_id: string | null;
          title: string | null;
          type: string;
          wa_id: string;
        };
        ComputedFields: never;
        Insert: {
          body?: string | null;
          handled_at?: string | null;
          id?: string;
          media_id?: string | null;
          media_mime?: string | null;
          message_id: string;
          phone_number_id: string;
          received_at?: string;
          sender_name?: string | null;
          sender_phone?: string | null;
          sent_at?: string | null;
          store_id?: string | null;
          title?: string | null;
          type: string;
          wa_id: string;
        };
        Update: {
          body?: string | null;
          handled_at?: string | null;
          id?: string;
          media_id?: string | null;
          media_mime?: string | null;
          message_id?: string;
          phone_number_id?: string;
          received_at?: string;
          sender_name?: string | null;
          sender_phone?: string | null;
          sent_at?: string | null;
          store_id?: string | null;
          title?: string | null;
          type?: string;
          wa_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'whatsapp_events_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      whatsapp_link_codes: {
        Row: {
          code_hash: string;
          created_at: string;
          expires_at: string;
          used_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          code_hash: string;
          created_at?: string;
          expires_at: string;
          used_at?: string | null;
          user_id: string;
        };
        Update: {
          code_hash?: string;
          created_at?: string;
          expires_at?: string;
          used_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'whatsapp_link_codes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      whatsapp_messages: {
        Row: {
          body: string;
          chat_id: string;
          client_key: string | null;
          created_at: string;
          direction: string;
          from_bot: boolean;
          id: string;
          kind: string;
          media_id: string | null;
          media_status: string | null;
          media_upload_id: string | null;
          pending: boolean;
          sent_by: string | null;
          store_id: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          chat_id: string;
          client_key?: string | null;
          created_at?: string;
          direction: string;
          from_bot?: boolean;
          id?: string;
          kind?: string;
          media_id?: string | null;
          media_status?: string | null;
          media_upload_id?: string | null;
          pending?: boolean;
          sent_by?: string | null;
          store_id: string;
        };
        Update: {
          body?: string;
          chat_id?: string;
          client_key?: string | null;
          created_at?: string;
          direction?: string;
          from_bot?: boolean;
          id?: string;
          kind?: string;
          media_id?: string | null;
          media_status?: string | null;
          media_upload_id?: string | null;
          pending?: boolean;
          sent_by?: string | null;
          store_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'whatsapp_messages_chat_id_fkey';
            columns: ['chat_id'];
            isOneToOne: false;
            referencedRelation: 'whatsapp_chats';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'whatsapp_messages_media_upload_id_fkey';
            columns: ['media_upload_id'];
            isOneToOne: false;
            referencedRelation: 'media_uploads';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'whatsapp_messages_sent_by_fkey';
            columns: ['sent_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'whatsapp_messages_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      whatsapp_routes: {
        Row: {
          phone_number_id: string;
          store_id: string;
          updated_at: string;
          wa_id: string;
        };
        ComputedFields: never;
        Insert: {
          phone_number_id: string;
          store_id: string;
          updated_at?: string;
          wa_id: string;
        };
        Update: {
          phone_number_id?: string;
          store_id?: string;
          updated_at?: string;
          wa_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'whatsapp_routes_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
      whatsapp_sends: {
        Row: {
          attempts: number;
          claimed_at: string;
          notification_id: string;
          sent_at: string | null;
          store_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          claimed_at?: string;
          notification_id: string;
          sent_at?: string | null;
          store_id?: string | null;
        };
        Update: {
          attempts?: number;
          claimed_at?: string;
          notification_id?: string;
          sent_at?: string | null;
          store_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'whatsapp_sends_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      ledger_balances: {
        Row: {
          account_id: string;
          balance_paise: number | null;
          credit_paise: number;
          debit_paise: number;
          store_id: string | null;
          type: Database['public']['Enums']['ledger_account_type'];
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: 'ledger_accounts_store_id_fkey';
            columns: ['store_id'];
            isOneToOne: false;
            referencedRelation: 'stores';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Functions: {
      abandon_checkout: {
        Args: {
          p_actor?: Json;
          p_order_id: string;
          p_reason: string;
          p_release_key?: boolean;
          p_request_id?: string;
        };
        Returns: boolean;
      };
      accept_brand_invite: {
        Args: {
          p_actor?: Json;
          p_email: string;
          p_now?: string;
          p_request_id?: string;
          p_token_hash: string;
          p_user_id: string;
        };
        Returns: {
          created_at: string;
          description: string;
          id: string;
          logo_url: string | null;
          name: string;
          owner_id: string | null;
          slug: string;
          status: Database['public']['Enums']['store_status'];
          status_reason: string | null;
          template_store_id: string | null;
          updated_at: string;
        };
        SetofOptions: {
          from: '*';
          to: 'brands';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      accept_order: {
        Args: { p_actor?: Json; p_order_id: string; p_request_id?: string };
        Returns: boolean;
      };
      accept_store_invite: {
        Args: {
          p_actor?: Json;
          p_email: string;
          p_now?: string;
          p_request_id?: string;
          p_token_hash: string;
          p_user_id: string;
        };
        Returns: {
          created_at: string;
          created_by: string | null;
          id: string;
          role: Database['public']['Enums']['store_role'];
          store_id: string;
          user_id: string;
        };
        SetofOptions: {
          from: '*';
          to: 'store_memberships';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      add_expense: {
        Args: {
          p_actor?: Json;
          p_amount_paise: number;
          p_category: Database['public']['Enums']['expense_category'];
          p_id: string;
          p_incurred_on: string;
          p_note?: string;
          p_recurrence: string;
          p_request_id?: string;
          p_store_id: string;
        };
        Returns: boolean;
      };
      add_favourite_store: { Args: { p_store_id: string; p_user_id: string }; Returns: undefined };
      adjust_stock: {
        Args: {
          p_actor?: Json;
          p_delta?: number;
          p_menu_item_id: string;
          p_reason?: Database['public']['Enums']['stock_reason'];
          p_request_id?: string;
          p_set?: number;
          p_store_id: string;
          p_untracked?: boolean;
        };
        Returns: number;
      };
      analytics_brand_summary: {
        Args: { p_brand_id: string; p_from: string; p_to: string };
        Returns: {
          commission_paise: number;
          gross_sales_paise: number;
          name: string;
          net_sales_paise: number;
          new_customers: number;
          orders_cancelled: number;
          orders_collected: number;
          orders_expired: number;
          orders_paid: number;
          orders_rejected: number;
          rating_count: number;
          rating_sum: number;
          refunds_paise: number;
          sla_breaches: number;
          slug: string;
          store_id: string;
        }[];
      };
      analytics_day_orders: {
        Args: { p_date: string; p_store_id: string };
        Returns: {
          acceptance_deadline: string | null;
          accepted_at: string | null;
          business_date: string | null;
          cancellation_policy_id: string | null;
          commission_bps: number | null;
          created_at: string;
          customer_name: string;
          customer_phone: string | null;
          estimated_ready_at: string;
          hold_expires_at: string | null;
          id: string;
          idempotency_key: string | null;
          note: string | null;
          order_number: number;
          paid_at: string | null;
          payment_status: Database['public']['Enums']['payment_status'];
          pickup_deadline: string | null;
          pickup_failed_attempts: number;
          pickup_from: string | null;
          pickup_method: string | null;
          pickup_token: string | null;
          pickup_until: string | null;
          pickup_verified_at: string | null;
          policy_snapshot: Json | null;
          promised_ready_at: string | null;
          ready_at: string | null;
          settled_at: string | null;
          sla_breached_at: string | null;
          sla_deadline: string | null;
          status: Database['public']['Enums']['order_status'];
          status_note: string | null;
          status_reason: string | null;
          store_id: string;
          store_name: string;
          total_paise: number;
          updated_at: string;
          user_id: string;
          window_run_id: string | null;
        }[];
        SetofOptions: {
          from: '*';
          to: 'orders';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      analytics_store_hours: {
        Args: { p_from: string; p_store_id: string; p_to: string };
        Returns: {
          avg_prep_minutes: number;
          hour: number;
          orders: number;
        }[];
      };
      analytics_store_items: {
        Args: {
          p_bottom: boolean;
          p_from: string;
          p_limit: number;
          p_store_id: string;
          p_to: string;
        };
        Returns: {
          gross_sales_paise: number;
          menu_item_id: string;
          name: string;
          qty_refunded: number;
          qty_sold: number;
        }[];
      };
      analytics_store_payouts: {
        Args: { p_from: string; p_store_id: string; p_to: string };
        Returns: {
          business_date: string;
          credited_paise: number;
          debited_paise: number;
        }[];
      };
      analytics_vendor_balance: { Args: { p_store_id: string }; Returns: number };
      answer_complaint: {
        Args: {
          p_actor?: Json;
          p_complaint_id: string;
          p_decision: string;
          p_note?: string;
          p_now?: string;
          p_request_id?: string;
          p_store_id?: string;
        };
        Returns: boolean;
      };
      apply_chat_turn: {
        Args: {
          p_changes: Json;
          p_chat_id: string;
          p_event_id: string;
          p_handoff?: Json;
          p_inbox?: string[];
          p_transcript?: Json;
          p_version: number;
        };
        Returns: string;
      };
      archive_brand: {
        Args: {
          p_actor?: Json;
          p_brand_id: string;
          p_owner_id?: string;
          p_reason: string;
          p_request_id?: string;
        };
        Returns: boolean;
      };
      archive_modifier_group: {
        Args: { p_actor?: Json; p_group_id: string; p_request_id?: string; p_store_id: string };
        Returns: undefined;
      };
      attach_complaint_photo: {
        Args: {
          p_actor?: Json;
          p_complaint_id: string;
          p_request_id?: string;
          p_upload_id: string;
          p_user_id: string;
        };
        Returns: boolean;
      };
      attach_payment: {
        Args: {
          p_actor?: Json;
          p_amount_paise: number;
          p_gateway_order_id: string;
          p_order_id: string;
          p_provider: string;
          p_request_id?: string;
        };
        Returns: string;
      };
      begin_refund_attempt: {
        Args: { p_refund_id: string };
        Returns: Database['public']['Enums']['refund_state'];
      };
      bundled_photo_refs: {
        Args: Record<PropertyKey, never>;
        Returns: {
          image_url: string;
          menu_rows: number;
          order_rows: number;
          store_id: string;
          store_rows: number;
        }[];
      };
      bundled_photo_row_count: { Args: Record<PropertyKey, never>; Returns: number };
      business_date: { Args: { p_at: string; p_timezone: string }; Returns: string };
      cancel_order:
        | {
            Args: {
              p_actor?: Json;
              p_by: string;
              p_expected_status: Database['public']['Enums']['order_status'];
              p_note?: string;
              p_order_id: string;
              p_reason?: string;
              p_refund_percent: number;
              p_request_id?: string;
            };
            Returns: boolean;
          }
        | {
            Args: {
              p_actor?: Json;
              p_from_statuses: Database['public']['Enums']['order_status'][];
              p_order_id: string;
              p_reason: Database['public']['Enums']['refund_reason'];
              p_request_id?: string;
            };
            Returns: boolean;
          };
      change_order_window_run: {
        Args: {
          p_actor?: Json;
          p_change: Json;
          p_now?: string;
          p_request_id?: string;
          p_run_id: string;
          p_store_id: string;
          p_window_id: string;
        };
        Returns: boolean;
      };
      claim_cart_handoff: {
        Args: { p_now?: string; p_token_hash: string };
        Returns: {
          id: string;
          items: Json;
          store_id: string;
          store_name: string;
          store_slug: string;
        }[];
      };
      claim_phone_code: {
        Args: {
          p_daily_max: number;
          p_now?: string;
          p_phone: string;
          p_phone_max: number;
          p_user_id: string;
          p_user_max: number;
          p_webhook_id?: string;
        };
        Returns: string;
      };
      claim_whatsapp_send: {
        Args: { p_notification_id: string; p_now?: string; p_store_id: string };
        Returns: string;
      };
      close_order_window_runs: { Args: { p_limit?: number; p_now?: string }; Returns: number };
      collect_order: {
        Args: {
          p_actor?: Json;
          p_code_ok: boolean;
          p_from_statuses: Database['public']['Enums']['order_status'][];
          p_method: string;
          p_order_id: string;
          p_request_id?: string;
        };
        Returns: string;
      };
      complete_media_upload: {
        Args: { p_actor?: Json; p_request_id?: string; p_store_id: string; p_upload_id: string };
        Returns: boolean;
      };
      confirm_chat_reply: { Args: { p_at?: string; p_message_id: string }; Returns: undefined };
      confirm_payment: {
        Args: {
          p_acceptance_enabled: boolean;
          p_actor?: Json;
          p_amount_paise: number;
          p_gateway_order_id: string;
          p_method: string;
          p_order_id: string;
          p_paid_at: string;
          p_promised_minutes?: number;
          p_provider: string;
          p_request_id?: string;
        };
        Returns: Database['public']['Enums']['order_status'];
      };
      copy_template_modifiers: {
        Args: { p_copy_item_ids: string[]; p_sync: boolean };
        Returns: string[];
      };
      create_brand: {
        Args: { p_actor?: Json; p_name: string; p_request_id?: string; p_slug: string };
        Returns: string;
      };
      create_brand_invite: {
        Args: {
          p_actor?: Json;
          p_brand_id: string;
          p_email: string;
          p_expires_at: string;
          p_now?: string;
          p_request_id?: string;
          p_token_hash: string;
        };
        Returns: {
          accepted_at: string | null;
          accepted_by: string | null;
          brand_id: string;
          created_at: string;
          created_by: string | null;
          email: string;
          expires_at: string;
          id: string;
          revoked_at: string | null;
          token_hash: string;
        };
        SetofOptions: {
          from: '*';
          to: 'brand_invites';
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_checkout: {
        Args: {
          p_actor?: Json;
          p_customer_name: string;
          p_customer_phone?: string;
          p_hold_seconds: number;
          p_idempotency_key?: string;
          p_lines: Json;
          p_modifiers_enabled?: boolean;
          p_note?: string;
          p_now?: string;
          p_policy_snapshot: Json;
          p_policy_version: number;
          p_preorders_on?: boolean;
          p_request_id?: string;
          p_store_id: string;
          p_user_id: string;
          p_window_run_id?: string;
        };
        Returns: string;
      };
      create_notification: {
        Args: {
          p_body: string;
          p_data: Json;
          p_event_id: string;
          p_occurred_at: string;
          p_push: boolean;
          p_request_id?: string;
          p_store_id: string;
          p_title: string;
          p_type: string;
          p_user_id: string;
          p_whatsapp?: boolean;
        };
        Returns: boolean;
      };
      create_store_from_template: {
        Args: {
          p_actor?: Json;
          p_address_line?: string;
          p_area?: string;
          p_brand_id: string;
          p_name: string;
          p_request_id?: string;
          p_slug: string;
        };
        Returns: string;
      };
      delete_expense: {
        Args: { p_actor?: Json; p_expense_id: string; p_request_id?: string; p_store_id: string };
        Returns: boolean;
      };
      delete_order_window: {
        Args: {
          p_actor?: Json;
          p_now?: string;
          p_request_id?: string;
          p_store_id: string;
          p_window_id: string;
        };
        Returns: boolean;
      };
      delete_own_account: {
        Args: { p_actor?: Json; p_request_id?: string; p_user_id: string };
        Returns: boolean;
      };
      detect_sla_breaches: { Args: { p_limit?: number; p_now?: string }; Returns: number };
      emit_event: {
        Args: {
          p_actor: Json;
          p_aggregate_id: string;
          p_aggregate_type: string;
          p_payload: Json;
          p_request_id: string;
          p_store_id: string;
          p_type: string;
        };
        Returns: string;
      };
      emit_recon_settlement: { Args: { p_catch_up?: boolean; p_now?: string }; Returns: string };
      emit_recon_sweep: { Args: Record<PropertyKey, never>; Returns: string };
      end_idle_sessions: { Args: { p_idle: string; p_now?: string }; Returns: number };
      ensure_brand_template: {
        Args: { p_actor?: Json; p_brand_id: string; p_request_id?: string };
        Returns: string;
      };
      escalate_complaints: { Args: { p_limit?: number; p_now?: string }; Returns: number };
      expire_acceptance: { Args: { p_limit?: number; p_now?: string }; Returns: number };
      expire_holds: { Args: { p_limit?: number; p_now?: string }; Returns: number };
      expire_order: {
        Args: { p_actor?: Json; p_order_id: string; p_request_id?: string };
        Returns: boolean;
      };
      expire_pickup_windows: { Args: { p_limit?: number; p_now?: string }; Returns: number };
      fake_gateway_refund: {
        Args: { p_amount_paise: number; p_id: string; p_refund_id: string };
        Returns: Json;
      };
      favourite_stores_of: {
        Args: { p_now?: string; p_user_id: string };
        Returns: {
          store_ids: string[];
          suggested_store_ids: string[];
        }[];
      };
      fill_order_window_runs: { Args: { p_now?: string; p_window_id?: string }; Returns: number };
      finish_media_upload: {
        Args: {
          p_actor?: Json;
          p_failure?: string;
          p_request_id?: string;
          p_status: Database['public']['Enums']['media_upload_status'];
          p_upload_id: string;
          p_variants?: Json;
        };
        Returns: boolean;
      };
      forget_unproved_ways_in: { Args: { p_user_id: string }; Returns: undefined };
      give_pickup_token: { Args: { p_order_id: string; p_store_id: string }; Returns: string };
      hand_back_chats: { Args: { p_now?: string }; Returns: number };
      hold_email_code_check: {
        Args: { p_code: string; p_seconds: number; p_user_id: string };
        Returns: string;
      };
      hook_before_user_created: { Args: { event: Json }; Returns: Json };
      item_cost_on: {
        Args: { p_date: string; p_menu_item_id: string };
        Returns: {
          effective_from: string;
          from_template: boolean;
          unit_cost_paise: number;
        }[];
      };
      ledger_integrity: {
        Args: Record<PropertyKey, never>;
        Returns: {
          detail: Json;
          ref_id: string;
          violation: string;
        }[];
      };
      link_whatsapp: {
        Args: {
          p_code_hash: string;
          p_now?: string;
          p_request_id?: string;
          p_sender_phone: string;
          p_wa_id: string;
        };
        Returns: string;
      };
      link_whatsapp_from_order: {
        Args: { p_now?: string; p_order_id: string; p_request_id?: string; p_user_id: string };
        Returns: string;
      };
      list_store_chats: {
        Args: {
          p_before_at?: string;
          p_before_id?: string;
          p_limit?: number;
          p_mode?: string;
          p_store_id: string;
        };
        Returns: {
          customer_name: string;
          handed_over_at: string;
          id: string;
          last_at: string;
          last_body: string;
          last_direction: string;
          last_from_bot: boolean;
          last_inbound_at: string;
          last_kind: string;
          mode: string;
          order_id: string;
        }[];
      };
      lock_store_menu: { Args: { p_store_id: string }; Returns: undefined };
      mark_analytics_dirty: {
        Args: { p_from: string; p_store_id: string; p_to?: string };
        Returns: number;
      };
      mark_analytics_order: { Args: { p_order_id: string }; Returns: undefined };
      mark_email_verified: {
        Args: {
          p_actor: Json;
          p_email: string;
          p_method: string;
          p_request_id: string;
          p_user_id: string;
        };
        Returns: boolean;
      };
      mark_payment_failed: {
        Args: {
          p_actor?: Json;
          p_gateway_order_id: string;
          p_order_id: string;
          p_request_id?: string;
        };
        Returns: boolean;
      };
      mark_refund_processed: {
        Args: {
          p_actor?: Json;
          p_gateway_refund_id: string;
          p_refund_id: string;
          p_request_id?: string;
        };
        Returns: boolean;
      };
      mark_refund_retry: {
        Args: { p_error: string; p_give_up?: boolean; p_refund_id: string };
        Returns: Database['public']['Enums']['refund_state'];
      };
      media_sweep_candidates: {
        Args: { p_limit?: number; p_now?: string };
        Returns: {
          original_key: string;
          remove_keys: string[];
          upload_id: string;
        }[];
      };
      media_upload_shown: { Args: { p_upload_id: string }; Returns: boolean };
      moderate_review: {
        Args: {
          p_actor?: Json;
          p_reason: string;
          p_request_id?: string;
          p_review_id: string;
          p_status: string;
        };
        Returns: boolean;
      };
      move_bundled_photo: {
        Args: {
          p_actor?: Json;
          p_from: string;
          p_request_id?: string;
          p_store_id: string;
          p_to: string;
          p_variants: Json;
        };
        Returns: number;
      };
      next_pickup_token: { Args: { p_business_date: string; p_store_id: string }; Returns: string };
      open_complaint: {
        Args: {
          p_actor?: Json;
          p_body: string;
          p_kind: string;
          p_max_open?: number;
          p_now?: string;
          p_order_id?: string;
          p_request_id?: string;
          p_to_store: boolean;
          p_user_id: string;
        };
        Returns: string;
      };
      option_cost_on: {
        Args: { p_date: string; p_option_id: string };
        Returns: {
          effective_from: string;
          from_template: boolean;
          unit_cost_paise: number;
        }[];
      };
      order_line_cost: { Args: { p_date: string; p_order_item_id: string }; Returns: number };
      order_window_instant: {
        Args: { p_at: string; p_day: string; p_days_before: number; p_tz: string };
        Returns: string;
      };
      order_window_minute: { Args: { p_at: string; p_days_before: number }; Returns: number };
      order_window_schedule: {
        Args: { p_now: string; p_window_id: string };
        Returns: {
          cutoff_at: string;
          opens_at: string;
          pickup_from: string;
          pickup_on: string;
          pickup_until: string;
        }[];
      };
      order_window_snapshot: { Args: { p_window_id: string }; Returns: Json };
      pause_store: {
        Args: {
          p_actor?: Json;
          p_now?: string;
          p_reason?: string;
          p_request_id?: string;
          p_store_id: string;
          p_until?: string;
        };
        Returns: boolean;
      };
      place_counter_order: {
        Args: {
          p_acceptance_enabled: boolean;
          p_actor?: Json;
          p_order_id: string;
          p_promised_minutes?: number;
          p_request_id?: string;
        };
        Returns: Database['public']['Enums']['order_status'];
      };
      post_journal: {
        Args: {
          p_external_ref?: string;
          p_idempotency_key: string;
          p_kind: string;
          p_lines: Json;
          p_order_id: string;
        };
        Returns: string;
      };
      post_late_gateway_fees: {
        Args: { p_actor?: Json; p_gst_bps: number; p_limit: number };
        Returns: number;
      };
      post_order_settled: { Args: { p_order_id: string }; Returns: boolean };
      price_order_line: {
        Args: {
          p_base_paise: number;
          p_enabled: boolean;
          p_item_name: string;
          p_menu_item_id: string;
          p_option_ids: string[];
          p_store_id: string;
        };
        Returns: Json;
      };
      processes_handle: { Args: { p_max_age?: string; p_needs: string[] }; Returns: boolean };
      profile_name: { Args: { p_email: string; p_name: string }; Returns: string };
      profile_phone: { Args: { p_phone: string }; Returns: string };
      purge_cart_handoffs: { Args: { p_keep?: string; p_now?: string }; Returns: number };
      purge_cron_history: { Args: { p_keep?: string; p_now?: string }; Returns: number };
      purge_domain_events: { Args: { p_keep?: string; p_now?: string }; Returns: number };
      purge_fake_gateway_orders: { Args: { p_keep?: string; p_now?: string }; Returns: number };
      purge_notifications: { Args: { p_keep?: string; p_now?: string }; Returns: number };
      purge_payment_events: { Args: { p_keep?: string; p_now?: string }; Returns: number };
      purge_session_activity: { Args: Record<PropertyKey, never>; Returns: number };
      purge_whatsapp_events: { Args: { p_keep?: string; p_now?: string }; Returns: number };
      purge_whatsapp_messages: { Args: { p_keep?: string; p_now?: string }; Returns: number };
      push_template_items: {
        Args: {
          p_actor?: Json;
          p_brand_id: string;
          p_fields: string[];
          p_request_id?: string;
          p_store_ids: string[];
          p_template_item_ids: string[];
        };
        Returns: number;
      };
      queue_dead_letter: {
        Args: {
          p_attempts: number;
          p_error: string;
          p_message: Json;
          p_msg_id: number;
          p_queue: string;
        };
        Returns: boolean;
      };
      queue_delete: { Args: { p_msg_id: number; p_queue: string }; Returns: boolean };
      queue_metrics: {
        Args: { p_queue: string };
        Returns: {
          oldest_msg_age_sec: number;
          queue_length: number;
        }[];
      };
      queue_read: {
        Args: { p_poll_seconds: number; p_qty: number; p_queue: string; p_vt_seconds: number };
        Returns: {
          enqueued_at: string;
          message: Json;
          msg_id: number;
          read_ct: number;
        }[];
      };
      queue_retry: {
        Args: { p_delay_seconds: number; p_msg_id: number; p_queue: string };
        Returns: undefined;
      };
      queue_send_delayed: {
        Args: { p_delay_seconds: number; p_message: Json; p_queue: string };
        Returns: number;
      };
      rebuild_dirty_days: { Args: { p_limit?: number }; Returns: number };
      rebuild_store_day: { Args: { p_date: string; p_store_id: string }; Returns: undefined };
      rebuild_yesterday: { Args: { p_now?: string }; Returns: number };
      record_heartbeat: {
        Args: { p_capabilities: string[]; p_process: string; p_version: string };
        Returns: undefined;
      };
      record_payment_event: {
        Args: {
          p_gateway_order_id: string;
          p_kind: string;
          p_payload: Json;
          p_provider: string;
          p_provider_event_id: string;
        };
        Returns: boolean;
      };
      record_settlement: {
        Args: {
          p_actor?: Json;
          p_day: string;
          p_from: string;
          p_gst_bps: number;
          p_provider: string;
          p_report: Json;
          p_to: string;
        };
        Returns: Json;
      };
      record_store_view: {
        Args: { p_actor: Json; p_request_id?: string; p_store_id: string };
        Returns: undefined;
      };
      record_unrefunded_orders: {
        Args: { p_limit?: number };
        Returns: {
          exception_id: string;
          order_id: string;
          order_number: number;
        }[];
      };
      record_whatsapp_event: {
        Args: {
          p_body: string;
          p_media_id?: string;
          p_media_mime?: string;
          p_message_id: string;
          p_phone_number_id: string;
          p_request_id?: string;
          p_sender_name?: string;
          p_sender_phone: string;
          p_sent_at?: string;
          p_shared_number_id?: string;
          p_title?: string;
          p_type: string;
          p_wa_id: string;
        };
        Returns: string;
      };
      recount_rating: { Args: { p_entity_id: string; p_entity_type: string }; Returns: undefined };
      reject_order: {
        Args: {
          p_actor?: Json;
          p_note?: string;
          p_order_id: string;
          p_reason: string;
          p_request_id?: string;
        };
        Returns: boolean;
      };
      release_whatsapp_send: { Args: { p_notification_id: string }; Returns: undefined };
      remind_order_window_pickups: { Args: { p_limit?: number; p_now?: string }; Returns: number };
      reorder_menu: {
        Args: { p_actor?: Json; p_item_ids: string[]; p_request_id?: string; p_store_id: string };
        Returns: undefined;
      };
      report_review: {
        Args: {
          p_actor?: Json;
          p_reason: string;
          p_request_id?: string;
          p_review_id: string;
          p_store_id: string;
        };
        Returns: boolean;
      };
      request_refund: {
        Args: {
          p_actor?: Json;
          p_amount_paise: number;
          p_order_id: string;
          p_reason: Database['public']['Enums']['refund_reason'];
          p_request_id?: string;
        };
        Returns: string;
      };
      requeue_refund: { Args: { p_actor?: Json; p_refund_id: string }; Returns: boolean };
      reset_demo_orders: { Args: Record<PropertyKey, never>; Returns: undefined };
      resolve_job_failure: {
        Args: { p_id: number; p_replay: boolean; p_resolved_by?: string };
        Returns: boolean;
      };
      resolve_recon_exception: {
        Args: { p_actor: Json; p_id: string; p_note: string; p_request_id?: string };
        Returns: boolean;
      };
      resume_store: {
        Args: { p_actor?: Json; p_now?: string; p_request_id?: string; p_store_id: string };
        Returns: boolean;
      };
      retry_refund: {
        Args: { p_actor: Json; p_refund_id: string; p_request_id?: string };
        Returns: boolean;
      };
      return_order_stock: { Args: { p_order_id: string }; Returns: undefined };
      reveal_customer_phone: {
        Args: { p_actor: Json; p_order_id: string; p_request_id?: string; p_store_id: string };
        Returns: string;
      };
      run_order_deadlines: { Args: Record<PropertyKey, never>; Returns: undefined };
      run_places_taken: {
        Args: { p_run_ids: string[]; p_store_id: string };
        Returns: {
          orders: number;
          run_id: string;
          units: Json;
        }[];
      };
      run_prep_list: {
        Args: {
          p_run_id: string;
          p_statuses: Database['public']['Enums']['order_status'][];
          p_store_id: string;
        };
        Returns: {
          menu_item_id: string;
          name: string;
          note_groups: Json;
          notes: string[];
          options: Json;
          quantity: number;
        }[];
      };
      run_status_counts: {
        Args: { p_run_ids: string[]; p_store_id: string };
        Returns: {
          orders: number;
          run_id: string;
          status: Database['public']['Enums']['order_status'];
        }[];
      };
      save_modifier_group: {
        Args: {
          p_actor?: Json;
          p_group_id?: string;
          p_max_groups: number;
          p_max_select: number;
          p_min_select: number;
          p_name: string;
          p_options: Json;
          p_request_id?: string;
          p_store_id: string;
        };
        Returns: string;
      };
      save_order_window: {
        Args: {
          p_actor?: Json;
          p_items: Json;
          p_max_windows?: number;
          p_now?: string;
          p_request_id?: string;
          p_store_id: string;
          p_window: Json;
          p_window_id: string;
        };
        Returns: string;
      };
      set_cancellation_policy: {
        Args: {
          p_actor?: Json;
          p_request_id?: string;
          p_rules: Json;
          p_store_id: string;
          p_summary: string;
          p_template: string;
        };
        Returns: number;
      };
      set_item_cost: {
        Args: {
          p_actor?: Json;
          p_effective_from: string;
          p_menu_item_id: string;
          p_request_id?: string;
          p_store_id: string;
          p_unit_cost_paise: number;
        };
        Returns: boolean;
      };
      set_item_modifier_groups: {
        Args: {
          p_actor?: Json;
          p_group_ids: string[];
          p_item_id: string;
          p_request_id?: string;
          p_store_id: string;
        };
        Returns: boolean;
      };
      set_menu_availability: {
        Args: {
          p_actor?: Json;
          p_category?: string;
          p_is_available: boolean;
          p_item_ids?: string[];
          p_request_id?: string;
          p_store_id: string;
        };
        Returns: number;
      };
      set_option_cost: {
        Args: {
          p_actor?: Json;
          p_effective_from: string;
          p_option_id: string;
          p_request_id?: string;
          p_store_id: string;
          p_unit_cost_paise: number;
        };
        Returns: boolean;
      };
      set_store_hours: {
        Args: { p_actor?: Json; p_hours: Json; p_request_id?: string; p_store_id: string };
        Returns: boolean;
      };
      set_store_status:
        | {
            Args: {
              p_actor?: Json;
              p_request_id?: string;
              p_status: Database['public']['Enums']['store_status'];
              p_store_id: string;
            };
            Returns: string[];
          }
        | {
            Args: {
              p_actor?: Json;
              p_reason: string;
              p_request_id?: string;
              p_status: Database['public']['Enums']['store_status'];
              p_store_id: string;
            };
            Returns: boolean;
          };
      settle_unsettled_orders: {
        Args: { p_actor?: Json; p_after: string; p_limit: number; p_now: string };
        Returns: number;
      };
      store_collected_counts: {
        Args: { p_since: string; p_store_ids: string[] };
        Returns: {
          collected: number;
          store_id: string;
        }[];
      };
      store_item_costs: {
        Args: { p_date: string; p_store_id: string };
        Returns: {
          effective_from: string;
          from_template: boolean;
          menu_item_id: string;
          unit_cost_paise: number;
        }[];
      };
      store_open_orders: { Args: { p_store_id: string }; Returns: number };
      store_option_costs: {
        Args: { p_date: string; p_store_id: string };
        Returns: {
          effective_from: string;
          from_template: boolean;
          modifier_option_id: string;
          unit_cost_paise: number;
        }[];
      };
      store_publish_missing: { Args: { p_store_id: string }; Returns: string[] };
      store_whatsapp_media: {
        Args: {
          p_actor?: Json;
          p_byte_size: number;
          p_content_type: string;
          p_message_id: string;
          p_original_key: string;
          p_request_id?: string;
          p_upload_id: string;
        };
        Returns: boolean;
      };
      submit_review: {
        Args: {
          p_actor?: Json;
          p_comment?: string;
          p_items?: Json;
          p_now?: string;
          p_order_id: string;
          p_rating: number;
          p_request_id?: string;
          p_tags?: string[];
          p_user_id: string;
        };
        Returns: {
          outcome: string;
          review_id: string;
        }[];
      };
      touch_session: {
        Args: { p_idle: string; p_now?: string; p_session_id: string; p_user_id: string };
        Returns: boolean;
      };
      transition_run_orders: {
        Args: {
          p_actor?: Json;
          p_next_status: Database['public']['Enums']['order_status'];
          p_request_id?: string;
          p_run_id: string;
          p_store_id: string;
        };
        Returns: number;
      };
      trending_items: {
        Args: { p_limit: number; p_min_orders: number; p_since: string; p_store_id: string };
        Returns: {
          menu_item_id: string;
          orders: number;
        }[];
      };
      update_order_status: {
        Args: {
          p_actor?: Json;
          p_from_statuses: Database['public']['Enums']['order_status'][];
          p_next_status: Database['public']['Enums']['order_status'];
          p_order_id: string;
          p_request_id?: string;
        };
        Returns: boolean;
      };
      user_top_items: {
        Args: { p_limit: number; p_now?: string; p_store_id: string; p_user_id: string };
        Returns: {
          menu_item_id: string;
          order_count: number;
        }[];
      };
    };
    Enums: {
      acceptance_mode: 'AUTO' | 'LIMITED_ITEMS' | 'ALL';
      actor_type: 'USER' | 'WORKER' | 'RECONCILER' | 'WEBHOOK' | 'SCHEDULER' | 'SYSTEM';
      diet_marker: 'VEG' | 'NON_VEG' | 'EGG';
      expense_category:
        | 'RENT'
        | 'SALARIES'
        | 'UTILITIES'
        | 'INGREDIENTS'
        | 'PACKAGING'
        | 'MAINTENANCE'
        | 'MARKETING'
        | 'OTHER';
      ledger_account_type:
        | 'GATEWAY_CLEARING'
        | 'CUSTOMER_FUNDS'
        | 'VENDOR_PAYABLE'
        | 'PLATFORM_REVENUE'
        | 'GATEWAY_FEES'
        | 'REFUNDS_PAYABLE';
      media_upload_status: 'PENDING' | 'UPLOADED' | 'PROCESSED' | 'FAILED';
      media_visibility: 'PUBLIC' | 'PRIVATE';
      order_status:
        | 'PLACED'
        | 'PREPARING'
        | 'READY'
        | 'COLLECTED'
        | 'CANCELLED'
        | 'PENDING_PAYMENT'
        | 'AWAITING_ACCEPTANCE'
        | 'REJECTED'
        | 'EXPIRED'
        | 'ABANDONED';
      payment_state:
        'CREATED' | 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
      payment_status: 'PENDING' | 'PAID';
      refund_reason:
        | 'REJECTED_BY_STORE'
        | 'ACCEPTANCE_TIMEOUT'
        | 'STOCK_UNAVAILABLE'
        | 'SLA_BREACH'
        | 'STORE_CANCELLED'
        | 'CUSTOMER_CANCELLED'
        | 'LATE_PAYMENT';
      refund_state: 'REQUESTED' | 'PROCESSING' | 'PROCESSED' | 'MANUAL_REVIEW';
      schedule_exception_kind: 'CLOSED' | 'SPECIAL_HOURS';
      stock_reason: 'MANUAL_SET' | 'MANUAL_ADJUST' | 'WASTE';
      store_role: 'MANAGER' | 'STAFF';
      store_status: 'DRAFT' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
      user_role: 'CUSTOMER' | 'STAFF' | 'ADMIN';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      acceptance_mode: ['AUTO', 'LIMITED_ITEMS', 'ALL'],
      actor_type: ['USER', 'WORKER', 'RECONCILER', 'WEBHOOK', 'SCHEDULER', 'SYSTEM'],
      diet_marker: ['VEG', 'NON_VEG', 'EGG'],
      expense_category: [
        'RENT',
        'SALARIES',
        'UTILITIES',
        'INGREDIENTS',
        'PACKAGING',
        'MAINTENANCE',
        'MARKETING',
        'OTHER',
      ],
      ledger_account_type: [
        'GATEWAY_CLEARING',
        'CUSTOMER_FUNDS',
        'VENDOR_PAYABLE',
        'PLATFORM_REVENUE',
        'GATEWAY_FEES',
        'REFUNDS_PAYABLE',
      ],
      media_upload_status: ['PENDING', 'UPLOADED', 'PROCESSED', 'FAILED'],
      media_visibility: ['PUBLIC', 'PRIVATE'],
      order_status: [
        'PLACED',
        'PREPARING',
        'READY',
        'COLLECTED',
        'CANCELLED',
        'PENDING_PAYMENT',
        'AWAITING_ACCEPTANCE',
        'REJECTED',
        'EXPIRED',
        'ABANDONED',
      ],
      payment_state: [
        'CREATED',
        'PENDING',
        'PAID',
        'FAILED',
        'EXPIRED',
        'PARTIALLY_REFUNDED',
        'REFUNDED',
      ],
      payment_status: ['PENDING', 'PAID'],
      refund_reason: [
        'REJECTED_BY_STORE',
        'ACCEPTANCE_TIMEOUT',
        'STOCK_UNAVAILABLE',
        'SLA_BREACH',
        'STORE_CANCELLED',
        'CUSTOMER_CANCELLED',
        'LATE_PAYMENT',
      ],
      refund_state: ['REQUESTED', 'PROCESSING', 'PROCESSED', 'MANUAL_REVIEW'],
      schedule_exception_kind: ['CLOSED', 'SPECIAL_HOURS'],
      stock_reason: ['MANUAL_SET', 'MANUAL_ADJUST', 'WASTE'],
      store_role: ['MANAGER', 'STAFF'],
      store_status: ['DRAFT', 'ACTIVE', 'SUSPENDED', 'ARCHIVED'],
      user_role: ['CUSTOMER', 'STAFF', 'ADMIN'],
    },
  },
} as const;
