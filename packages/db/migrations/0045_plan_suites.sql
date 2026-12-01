-- =====================================================================
-- SynTax | Migration 0045 | Products follow the plan
-- Target : PostgreSQL 17
--
-- Pricing sells all-in-one plans (every product, income tax included) and
-- two packs: GST + Sign and TDS + Sign, each with Desk Lite and without
-- income tax. Until now subscriptions only knew the all-in-one plans, and a
-- firm's products (firms.enabled_suites) were never tied to what it bought.
--
--   app.suites_for_plan(code)  the products a plan includes, in one place
--   trg_plan_suites            when a subscription is created or its plan
--                              changes, the firm's products are set from it
--
-- A firm in its trial still uses every product (security/modules.ts); this
-- decides what a paying firm keeps.
-- =====================================================================
SET ROLE synextax_owner;

DO $$
DECLARE
  c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.firm_subscriptions'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%plan_code%'
  LOOP
    EXECUTE format('ALTER TABLE public.firm_subscriptions DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

ALTER TABLE public.firm_subscriptions
  ADD CONSTRAINT firm_subscriptions_plan_code_check
  CHECK (plan_code IN ('SOLO_PRACTITIONER', 'GROWTH_FIRM', 'SCALE_PRACTICE', 'GST_SIGN', 'TDS_SIGN'));

/* The products each plan includes. DIRECT is income tax. */
CREATE OR REPLACE FUNCTION app.suites_for_plan(p_plan text) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_plan
    WHEN 'SOLO_PRACTITIONER' THEN ARRAY['GST','TDS','SIGN','DESK','DIRECT']
    WHEN 'GROWTH_FIRM'       THEN ARRAY['GST','TDS','SIGN','DESK','DIRECT']
    WHEN 'SCALE_PRACTICE'    THEN ARRAY['GST','TDS','SIGN','DESK','DIRECT']
    WHEN 'GST_SIGN'          THEN ARRAY['GST','SIGN','DESK']
    WHEN 'TDS_SIGN'          THEN ARRAY['TDS','SIGN','DESK']
  END
$$;

/*
 * Runs as the owner: the application role cannot change a firm's products directly, only by the
 * plan it subscribes to. It touches only the subscription's own firm.
 */
CREATE OR REPLACE FUNCTION app.apply_plan_suites() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, app AS $$
BEGIN
  IF app.suites_for_plan(NEW.plan_code) IS NOT NULL THEN
    UPDATE public.firms SET enabled_suites = app.suites_for_plan(NEW.plan_code) WHERE id = NEW.firm_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app.apply_plan_suites() FROM PUBLIC;

/*
 * firms has FORCE ROW LEVEL SECURITY, which binds its owner too. The trigger above runs as the
 * owner, so the owner gets an update policy of its own. The application role is unaffected: it
 * still changes a firm only through p_firm_write.
 */
CREATE POLICY p_owner_plan_suites ON public.firms FOR UPDATE TO synextax_owner USING (true) WITH CHECK (true);
CREATE POLICY p_owner_plan_suites_read ON public.firms FOR SELECT TO synextax_owner USING (true);

CREATE TRIGGER trg_plan_suites
  AFTER INSERT OR UPDATE OF plan_code ON public.firm_subscriptions
  FOR EACH ROW EXECUTE FUNCTION app.apply_plan_suites();

RESET ROLE;
