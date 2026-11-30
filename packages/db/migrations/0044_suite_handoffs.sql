-- =====================================================================
-- SynTax | Migration 0044 | Handoffs between products
-- Target : PostgreSQL 17
--
-- One client list means a fact found in one product can be checked in
-- another: a contractor bill in the GST purchase register against the TDS
-- deductee register, TDS one client deducted on another against that
-- client's return, GST turnover against the return. Each such finding is a
-- handoff: an inbox item in the receiving product that a person accepts,
-- completes or dismisses. Nothing is filed or changed automatically.
--
--   suite_handoffs        the inbox, one row per finding (dedupe_key keeps
--                         a re-scan from raising the same finding twice)
--   vendor_tds_natures    a supplier's nature for TDS, confirmed once per
--                         client so the check stops guessing
-- =====================================================================
SET ROLE synextax_owner;

CREATE TABLE public.suite_handoffs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id          uuid NOT NULL REFERENCES public.firms(id),
  entity_id        uuid NOT NULL,
  kind             varchar(24) NOT NULL CHECK (kind IN ('GST_PURCHASE_TDS','TDS_CREDIT_ITR','GST_TURNOVER_ITR','BILLING_GSTR1','BANK_CHALLAN','SIGN_REQUEST','DOC_REQUEST')),
  from_suite       varchar(8) NOT NULL CHECK (from_suite IN ('GST','TDS','ITR','SIGN','DESK','BILLING','BANK')),
  to_suite         varchar(8) NOT NULL CHECK (to_suite IN ('GST','TDS','ITR','SIGN','DESK','BILLING','BANK')),
  dedupe_key       varchar(200) NOT NULL,
  period           varchar(10) NOT NULL,
  title            varchar(240) NOT NULL,
  detail           text NOT NULL DEFAULT '',
  amount           numeric(18,2) NOT NULL DEFAULT 0,
  href             varchar(300) NOT NULL DEFAULT '/',
  status           varchar(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACCEPTED','DONE','DISMISSED')),
  resolution_note  varchar(500),
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  resolved_by      uuid,
  resolved_at      timestamptz,
  UNIQUE (firm_id, id),
  UNIQUE (firm_id, dedupe_key),
  FOREIGN KEY (firm_id, entity_id) REFERENCES public.entities (firm_id, id),
  /* Dismissing needs a reason, so the next person knows why it was set aside. */
  CHECK (status <> 'DISMISSED' OR coalesce(length(trim(resolution_note)), 0) > 0)
);
CREATE INDEX ix_handoffs_inbox ON public.suite_handoffs (firm_id, to_suite, status, created_at DESC);
CREATE INDEX ix_handoffs_entity ON public.suite_handoffs (firm_id, entity_id, status);

CREATE TABLE public.vendor_tds_natures (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id      uuid NOT NULL REFERENCES public.firms(id),
  entity_id    uuid NOT NULL,
  vendor_pan   char(10) NOT NULL CHECK (vendor_pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  nature       varchar(16) NOT NULL CHECK (nature IN ('CONTRACTOR','RENT_BUILDING','RENT_PLANT','PROFESSIONAL','TECHNICAL','COMMISSION','NONE')),
  decided_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firm_id, id),
  UNIQUE (firm_id, entity_id, vendor_pan),
  FOREIGN KEY (firm_id, entity_id) REFERENCES public.entities (firm_id, id)
);

/* Triggers, row-level security and grants, as in 0038. */
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['suite_handoffs','vendor_tds_natures']
  LOOP
    EXECUTE format('CREATE TRIGGER trg_touch BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at()', t);
    EXECUTE format('CREATE TRIGGER trg_audit_%s AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()', t, t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY p_%s_tenant ON public.%I FOR ALL TO synextax_app
         USING (firm_id = (SELECT app.current_firm_id()) AND app.is_entity_visible(entity_id))
         WITH CHECK (firm_id = (SELECT app.current_firm_id()) AND app.is_entity_visible(entity_id))', t, t);
    EXECUTE format(
      'CREATE POLICY p_no_client_login ON public.%I AS RESTRICTIVE FOR ALL TO synextax_app
         USING ((SELECT app.current_user_role()) IS DISTINCT FROM ''CLIENT'')
         WITH CHECK ((SELECT app.current_user_role()) IS DISTINCT FROM ''CLIENT'')', t);
  END LOOP;
END;
$$;

/* Handoffs are resolved, never deleted; a supplier's nature can be changed. */
GRANT SELECT, INSERT, UPDATE ON public.suite_handoffs TO synextax_app;
GRANT SELECT, INSERT, UPDATE ON public.vendor_tds_natures TO synextax_app;

RESET ROLE;
