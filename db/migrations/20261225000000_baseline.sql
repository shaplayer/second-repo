-- Plain PostgreSQL 15+ baseline for a new BigStocks database.

--
-- Name: alert_subscriptions_touch(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.alert_subscriptions_touch() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if (to_jsonb(new) - 'user_id' - 'confirm_sent_at' - 'confirm_sends' - 'updated_at')
     is distinct from (to_jsonb(old) - 'user_id' - 'confirm_sent_at' - 'confirm_sends' - 'updated_at') then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;


--
-- Name: prevent_pick_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_pick_delete() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  raise exception 'Picks cannot be deleted. Close the pick instead.';
end;
$$;


--
-- Name: admin_content_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_content_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    preset text NOT NULL,
    range_start timestamp with time zone NOT NULL,
    range_end timestamp with time zone NOT NULL,
    instructions text DEFAULT ''::text NOT NULL,
    provenance text DEFAULT 'real'::text NOT NULL,
    summary text,
    approved_at timestamp with time zone,
    social_output jsonb,
    drafts jsonb,
    summary_data jsonb,
    evidence jsonb,
    sources jsonb,
    social_data jsonb,
    generation_stage text,
    generation_status text,
    generation_error text,
    generation_claimed_at timestamp with time zone,
    generation_token uuid,
    CONSTRAINT admin_content_runs_check CHECK ((range_start < range_end)),
    CONSTRAINT admin_content_runs_generation_stage_check CHECK ((generation_stage = ANY (ARRAY['summary'::text, 'social'::text]))),
    CONSTRAINT admin_content_runs_generation_status_check CHECK ((generation_status = ANY (ARRAY['queued'::text, 'working'::text, 'failed'::text, 'completed'::text]))),
    CONSTRAINT admin_content_runs_preset_check CHECK ((preset = ANY (ARRAY['quarter_hour'::text, 'hourly'::text, 'daily'::text, 'weekly'::text, 'custom'::text]))),
    CONSTRAINT admin_content_runs_provenance_check CHECK ((provenance = ANY (ARRAY['mock'::text, 'real'::text])))
);


--
-- Name: alert_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_events (
    id bigint NOT NULL,
    subscription_id bigint NOT NULL,
    item_type text NOT NULL,
    item_ref text NOT NULL,
    dedupe_key text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    digest_id bigint,
    provider_message_id text,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    batch_key text,
    CONSTRAINT alert_events_item_type_check CHECK ((item_type = ANY (ARRAY['filing'::text, 'news'::text, 'pick'::text]))),
    CONSTRAINT alert_events_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'digest'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'suppressed'::text])))
);


--
-- Name: alert_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.alert_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.alert_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: alert_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_subscriptions (
    id bigint NOT NULL,
    user_id uuid,
    channel text NOT NULL,
    address text NOT NULL,
    cik bigint,
    categories text[] DEFAULT '{press,earnings,news,insider}'::text[] NOT NULL,
    cadence text DEFAULT 'instant'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    confirm_token text,
    unsubscribe_token text NOT NULL,
    legacy_token text,
    consent_text text,
    consent_at timestamp with time zone,
    consent_ip text,
    consent_user_agent text,
    source text,
    confirmed_at timestamp with time zone,
    unsubscribed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    backfilled_at timestamp with time zone,
    legacy jsonb,
    confirm_sent_at timestamp with time zone,
    confirm_sends integer DEFAULT 0 NOT NULL,
    confirm_batch text,
    legacy_tokens text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT alert_subscriptions_address_shape CHECK ((((channel = 'email'::text) AND (address = lower(address)) AND (address ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'::text)) OR ((channel = 'sms'::text) AND (address ~ '^\+[1-9][0-9]{6,14}$'::text)))),
    CONSTRAINT alert_subscriptions_cadence_check CHECK ((cadence = ANY (ARRAY['instant'::text, 'digest'::text]))),
    CONSTRAINT alert_subscriptions_categories_check CHECK ((categories <@ ARRAY['picks'::text, 'press'::text, 'earnings'::text, 'news'::text, 'insider'::text, 'ipo'::text, 'proxy'::text])),
    CONSTRAINT alert_subscriptions_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text]))),
    CONSTRAINT alert_subscriptions_confirm_token_check CHECK ((confirm_token ~ '^[A-Za-z0-9_-]{20,64}$'::text)),
    CONSTRAINT alert_subscriptions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'unsubscribed'::text]))),
    CONSTRAINT alert_subscriptions_unsubscribe_token_check CHECK ((unsubscribe_token ~ '^[A-Za-z0-9_-]{20,64}$'::text))
);


--
-- Name: alert_subscriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.alert_subscriptions ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.alert_subscriptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: api_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.api_keys (
    key_hash text NOT NULL,
    name text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: article_x_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.article_x_drafts (
    item_id text NOT NULL,
    input_hash text NOT NULL,
    draft text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: backfill_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.backfill_runs (
    id bigint NOT NULL,
    ran_at timestamp with time zone DEFAULT now() NOT NULL,
    cutover boolean DEFAULT false NOT NULL,
    ok boolean NOT NULL,
    report jsonb NOT NULL
);


--
-- Name: backfill_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.backfill_runs ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.backfill_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: benzinga_articles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.benzinga_articles (
    article_id text NOT NULL,
    news_id bigint NOT NULL
);


--
-- Name: broadcasts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.broadcasts (
    id bigint NOT NULL,
    pick_id uuid,
    channels text[] NOT NULL,
    subject text NOT NULL,
    text_body text NOT NULL,
    html_body text NOT NULL,
    sms_body text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    email_cursor bigint DEFAULT 0 NOT NULL,
    sms_cursor bigint DEFAULT 0 NOT NULL,
    emails_sent integer DEFAULT 0 NOT NULL,
    texts_sent integer DEFAULT 0 NOT NULL,
    failed integer DEFAULT 0 NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    imported_from text,
    legacy_id text,
    legacy jsonb,
    CONSTRAINT broadcasts_channels_check CHECK (((cardinality(channels) > 0) AND (channels <@ ARRAY['email'::text, 'sms'::text]))),
    CONSTRAINT broadcasts_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'done'::text, 'failed'::text])))
);


--
-- Name: broadcasts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.broadcasts ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.broadcasts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.companies (
    cik bigint NOT NULL,
    ticker text,
    name text NOT NULL,
    exchange text,
    tv_symbol text,
    sic text,
    sic_description text,
    website text,
    phone text,
    fiscal_year_end text,
    is_emerging_growth boolean,
    tracked boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    city text,
    state text,
    filer_category text,
    profile_checked_at timestamp with time zone,
    facts_checked_at timestamp with time zone,
    viewed_at timestamp with time zone,
    CONSTRAINT companies_cik_check CHECK ((cik > 0)),
    CONSTRAINT companies_name_check CHECK ((btrim(name) <> ''::text)),
    CONSTRAINT companies_ticker_check CHECK (((ticker IS NULL) OR (ticker ~ '^[A-Z][A-Z0-9.]{0,9}$'::text)))
);


--
-- Name: company_tickers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_tickers (
    ticker text NOT NULL,
    cik bigint NOT NULL,
    exchange text,
    is_primary boolean DEFAULT false NOT NULL,
    CONSTRAINT company_tickers_ticker_check CHECK ((ticker ~ '^[A-Z][A-Z0-9.]{0,9}$'::text))
);


--
-- Name: digests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.digests (
    id bigint NOT NULL,
    channel text DEFAULT 'email'::text NOT NULL,
    address text NOT NULL,
    item_count integer NOT NULL,
    status text DEFAULT 'sending'::text NOT NULL,
    provider_message_id text,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT digests_channel_check CHECK ((channel = 'email'::text)),
    CONSTRAINT digests_item_count_check CHECK ((item_count > 0)),
    CONSTRAINT digests_status_check CHECK ((status = ANY (ARRAY['sending'::text, 'sent'::text, 'failed'::text])))
);


--
-- Name: digests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.digests ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.digests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: filings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.filings (
    accession text NOT NULL,
    cik bigint NOT NULL,
    form text NOT NULL,
    items text[] DEFAULT '{}'::text[] NOT NULL,
    accepted_at timestamp with time zone NOT NULL,
    filed_date date NOT NULL,
    primary_url text NOT NULL,
    index_url text NOT NULL,
    ingested_at timestamp with time zone DEFAULT now() NOT NULL,
    title text,
    primary_document text,
    detail_checked_at timestamp with time zone,
    detail_error text,
    matched_at timestamp with time zone,
    category text,
    CONSTRAINT filings_accession_check CHECK ((accession ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'::text)),
    CONSTRAINT filings_category_check CHECK (((category IS NULL) OR (category = ANY (ARRAY['earnings'::text, 'news'::text, 'insider'::text, 'ipo'::text, 'proxy'::text])))),
    CONSTRAINT filings_form_check CHECK ((btrim(form) <> ''::text)),
    CONSTRAINT filings_index_url_check CHECK ((index_url ~~ 'https://www.sec.gov/Archives/%'::text)),
    CONSTRAINT filings_primary_url_check CHECK ((primary_url ~~ 'https://www.sec.gov/Archives/%'::text))
);


--
-- Name: fundamentals_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fundamentals_snapshots (
    cik bigint NOT NULL,
    as_of date NOT NULL,
    quarters jsonb NOT NULL,
    ttm jsonb NOT NULL,
    score jsonb,
    verdict text,
    rule_set text DEFAULT 'standard'::text NOT NULL,
    no_score_reason text,
    source_filed date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fundamentals_snapshots_check CHECK (((verdict IS NOT NULL) OR (no_score_reason IS NOT NULL))),
    CONSTRAINT fundamentals_snapshots_rule_set_check CHECK ((rule_set = ANY (ARRAY['standard'::text, 'growth'::text]))),
    CONSTRAINT fundamentals_snapshots_verdict_check CHECK ((verdict = ANY (ARRAY['Strong'::text, 'Mixed'::text, 'Weak'::text])))
);


--
-- Name: inquiries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inquiries (
    id bigint NOT NULL,
    name text NOT NULL,
    company text NOT NULL,
    ticker text,
    email text NOT NULL,
    phone text,
    package text,
    message text,
    ip text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    handled_at timestamp with time zone,
    notified_at timestamp with time zone,
    imported_from text,
    legacy_id text
);


--
-- Name: inquiries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.inquiries ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.inquiries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: job_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_state (
    job text NOT NULL,
    last_run_at timestamp with time zone,
    last_success_at timestamp with time zone,
    last_error text,
    last_error_at timestamp with time zone,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_state_job_check CHECK ((job ~ '^[a-z][a-z0-9_.:-]{1,60}$'::text))
);


--
-- Name: login_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.login_tokens (
    token_hash text NOT NULL,
    email text NOT NULL,
    next_path text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    ip text,
    CONSTRAINT login_tokens_email_check CHECK ((email = lower(email))),
    CONSTRAINT login_tokens_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: news; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.news (
    id bigint NOT NULL,
    source text NOT NULL,
    accession text,
    exhibit text,
    cik bigint,
    ticker text,
    company_name text,
    title text NOT NULL,
    body_text text,
    url text NOT NULL,
    published_at timestamp with time zone NOT NULL,
    ingested_at timestamp with time zone DEFAULT now() NOT NULL,
    matched_at timestamp with time zone,
    source_item_id text,
    CONSTRAINT news_sec_rows_point_at_sec CHECK ((((source = 'sec'::text) AND (accession IS NOT NULL) AND (exhibit IS NOT NULL) AND (cik IS NOT NULL) AND (url ~~ 'https://www.sec.gov/Archives/%'::text)) OR ((source <> 'sec'::text) AND (accession IS NULL) AND (exhibit IS NULL)))),
    CONSTRAINT news_title_check CHECK ((btrim(title) <> ''::text)),
    CONSTRAINT news_url_check CHECK ((url ~~ 'https://%'::text))
);


--
-- Name: news_companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.news_companies (
    news_id bigint NOT NULL,
    cik bigint NOT NULL
);


--
-- Name: news_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.news ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.news_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: news_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.news_sources (
    key text NOT NULL,
    name text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    can_store_body boolean DEFAULT false NOT NULL,
    can_summarize boolean DEFAULT false NOT NULL,
    terms_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT news_sources_key_check CHECK ((key ~ '^[a-z][a-z0-9_]{1,30}$'::text))
);


--
-- Name: pick_api_keys; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.pick_api_keys AS
 SELECT key_hash,
    name,
    created_by,
    created_at
   FROM public.api_keys;


--
-- Name: picks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.picks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticker text NOT NULL,
    company_name text NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    why text NOT NULL,
    author text NOT NULL,
    tier text NOT NULL,
    posted_at timestamp with time zone DEFAULT now() NOT NULL,
    price_at_post numeric,
    owns_shares boolean,
    ownership_note text DEFAULT ''::text NOT NULL,
    sponsor jsonb,
    closed_at timestamp with time zone,
    price_at_close numeric,
    cik bigint,
    disclosure_text text,
    imported_from text,
    legacy_id text,
    legacy jsonb,
    source_url text,
    matched_at timestamp with time zone,
    starts_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT picks_kind_check CHECK ((kind = ANY (ARRAY['pick'::text, 'sponsored'::text]))),
    CONSTRAINT picks_source_url_check CHECK (((source_url IS NULL) OR (source_url ~~ 'https://%'::text))),
    CONSTRAINT picks_tier_check CHECK ((tier = ANY (ARRAY['free'::text, 'members'::text]))),
    CONSTRAINT sponsored_needs_disclosure CHECK (((kind = 'pick'::text) OR ((sponsor IS NOT NULL) AND (COALESCE((sponsor ->> 'payer'::text), ''::text) <> ''::text) AND (COALESCE((sponsor ->> 'amount'::text), ''::text) <> ''::text) AND (COALESCE((sponsor ->> 'form'::text), ''::text) <> ''::text)) OR ((COALESCE(imported_from, ''::text) = 'data-site:alerts'::text) AND (COALESCE(btrim(disclosure_text), ''::text) <> ''::text))))
);


--
-- Name: rate_limits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rate_limits (
    bucket text NOT NULL,
    key text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    hits integer DEFAULT 1 NOT NULL
);


--
-- Name: sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sessions (
    id_hash text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    user_agent text,
    ip text,
    CONSTRAINT sessions_id_hash_check CHECK ((id_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: summaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.summaries (
    id bigint NOT NULL,
    accession text,
    news_id bigint,
    kind text NOT NULL,
    model text,
    prompt_version integer NOT NULL,
    headline text NOT NULL,
    bullets text[] NOT NULL,
    why_it_matters text DEFAULT ''::text NOT NULL,
    tone text NOT NULL,
    importance text NOT NULL,
    category text NOT NULL,
    source_url text NOT NULL,
    input_tokens integer,
    output_tokens integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    one_sentence text,
    CONSTRAINT summaries_ai_names_its_model CHECK (((kind = 'ai'::text) = (model IS NOT NULL))),
    CONSTRAINT summaries_kind_check CHECK ((kind = ANY (ARRAY['ai'::text, 'rule'::text]))),
    CONSTRAINT summaries_one_subject CHECK (((accession IS NOT NULL) <> (news_id IS NOT NULL))),
    CONSTRAINT summaries_source_url_check CHECK ((source_url ~~ 'https://%'::text))
);


--
-- Name: summaries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.summaries ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.summaries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: summary_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.summary_jobs (
    id bigint NOT NULL,
    accession text,
    news_id bigint,
    reason text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_at timestamp with time zone,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT summary_jobs_one_subject CHECK (((accession IS NOT NULL) <> (news_id IS NOT NULL))),
    CONSTRAINT summary_jobs_reason_check CHECK ((reason = ANY (ARRAY['viewed'::text, 'subscribed'::text, 'pick'::text, 'backfill'::text]))),
    CONSTRAINT summary_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'working'::text, 'done'::text, 'failed'::text])))
);


--
-- Name: summary_jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.summary_jobs ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.summary_jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: suppressions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.suppressions (
    channel text NOT NULL,
    address text NOT NULL,
    reason text NOT NULL,
    detail jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT suppressions_address_lower CHECK ((address = lower(address))),
    CONSTRAINT suppressions_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text]))),
    CONSTRAINT suppressions_reason_check CHECK ((reason = ANY (ARRAY['bounce'::text, 'complaint'::text, 'manual'::text, 'stop'::text])))
);


--
-- Name: test_alert_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.test_alert_recipients (
    id bigint NOT NULL,
    delivery_key uuid DEFAULT gen_random_uuid() NOT NULL,
    test_alert_id bigint NOT NULL,
    subscription_id bigint NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    provider_message_id text,
    error text,
    CONSTRAINT test_alert_recipients_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'sent'::text, 'suppressed'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: test_alert_recipients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.test_alert_recipients ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.test_alert_recipients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: test_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.test_alerts (
    id bigint NOT NULL,
    created_by uuid NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_at timestamp with time zone
);


--
-- Name: test_alerts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.test_alerts ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.test_alerts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    display_name text,
    chat_banned boolean DEFAULT false NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_sign_in_at timestamp with time zone
);


--
-- Name: watchlists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.watchlists (
    user_id uuid NOT NULL,
    cik bigint NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    backfilled_at timestamp with time zone
);


--
-- Name: admin_content_runs admin_content_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_content_runs
    ADD CONSTRAINT admin_content_runs_pkey PRIMARY KEY (id);


--
-- Name: alert_events alert_events_once_per_person_per_item; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_events
    ADD CONSTRAINT alert_events_once_per_person_per_item UNIQUE (subscription_id, dedupe_key);


--
-- Name: alert_events alert_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_events
    ADD CONSTRAINT alert_events_pkey PRIMARY KEY (id);


--
-- Name: alert_subscriptions alert_subscriptions_confirm_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_subscriptions
    ADD CONSTRAINT alert_subscriptions_confirm_token_key UNIQUE (confirm_token);


--
-- Name: alert_subscriptions alert_subscriptions_one_per_address_and_company; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_subscriptions
    ADD CONSTRAINT alert_subscriptions_one_per_address_and_company UNIQUE NULLS NOT DISTINCT (channel, address, cik);


--
-- Name: alert_subscriptions alert_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_subscriptions
    ADD CONSTRAINT alert_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: alert_subscriptions alert_subscriptions_unsubscribe_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_subscriptions
    ADD CONSTRAINT alert_subscriptions_unsubscribe_token_key UNIQUE (unsubscribe_token);


--
-- Name: article_x_drafts article_x_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.article_x_drafts
    ADD CONSTRAINT article_x_drafts_pkey PRIMARY KEY (item_id);


--
-- Name: backfill_runs backfill_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.backfill_runs
    ADD CONSTRAINT backfill_runs_pkey PRIMARY KEY (id);


--
-- Name: benzinga_articles benzinga_articles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.benzinga_articles
    ADD CONSTRAINT benzinga_articles_pkey PRIMARY KEY (article_id);


--
-- Name: broadcasts broadcasts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.broadcasts
    ADD CONSTRAINT broadcasts_pkey PRIMARY KEY (id);


--
-- Name: companies companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_pkey PRIMARY KEY (cik);


--
-- Name: companies companies_ticker_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_ticker_key UNIQUE (ticker);


--
-- Name: company_tickers company_tickers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_tickers
    ADD CONSTRAINT company_tickers_pkey PRIMARY KEY (ticker);


--
-- Name: digests digests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.digests
    ADD CONSTRAINT digests_pkey PRIMARY KEY (id);


--
-- Name: filings filings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.filings
    ADD CONSTRAINT filings_pkey PRIMARY KEY (accession);


--
-- Name: fundamentals_snapshots fundamentals_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fundamentals_snapshots
    ADD CONSTRAINT fundamentals_snapshots_pkey PRIMARY KEY (cik, as_of);


--
-- Name: inquiries inquiries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inquiries
    ADD CONSTRAINT inquiries_pkey PRIMARY KEY (id);


--
-- Name: job_state job_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_state
    ADD CONSTRAINT job_state_pkey PRIMARY KEY (job);


--
-- Name: login_tokens login_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_tokens
    ADD CONSTRAINT login_tokens_pkey PRIMARY KEY (token_hash);


--
-- Name: news news_accession_exhibit_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news
    ADD CONSTRAINT news_accession_exhibit_key UNIQUE (accession, exhibit);


--
-- Name: news_companies news_companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news_companies
    ADD CONSTRAINT news_companies_pkey PRIMARY KEY (news_id, cik);


--
-- Name: news news_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news
    ADD CONSTRAINT news_pkey PRIMARY KEY (id);


--
-- Name: news_sources news_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news_sources
    ADD CONSTRAINT news_sources_pkey PRIMARY KEY (key);


--
-- Name: api_keys pick_api_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT pick_api_keys_pkey PRIMARY KEY (key_hash);


--
-- Name: picks picks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.picks
    ADD CONSTRAINT picks_pkey PRIMARY KEY (id);


--
-- Name: rate_limits rate_limits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rate_limits
    ADD CONSTRAINT rate_limits_pkey PRIMARY KEY (bucket, key, window_start);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id_hash);


--
-- Name: summaries summaries_accession_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summaries
    ADD CONSTRAINT summaries_accession_key UNIQUE (accession);


--
-- Name: summaries summaries_news_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summaries
    ADD CONSTRAINT summaries_news_id_key UNIQUE (news_id);


--
-- Name: summaries summaries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summaries
    ADD CONSTRAINT summaries_pkey PRIMARY KEY (id);


--
-- Name: summary_jobs summary_jobs_accession_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summary_jobs
    ADD CONSTRAINT summary_jobs_accession_key UNIQUE (accession);


--
-- Name: summary_jobs summary_jobs_news_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summary_jobs
    ADD CONSTRAINT summary_jobs_news_id_key UNIQUE (news_id);


--
-- Name: summary_jobs summary_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summary_jobs
    ADD CONSTRAINT summary_jobs_pkey PRIMARY KEY (id);


--
-- Name: suppressions suppressions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.suppressions
    ADD CONSTRAINT suppressions_pkey PRIMARY KEY (channel, address);


--
-- Name: test_alert_recipients test_alert_recipients_delivery_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_alert_recipients
    ADD CONSTRAINT test_alert_recipients_delivery_key_key UNIQUE (delivery_key);


--
-- Name: test_alert_recipients test_alert_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_alert_recipients
    ADD CONSTRAINT test_alert_recipients_pkey PRIMARY KEY (id);


--
-- Name: test_alert_recipients test_alert_recipients_test_alert_id_subscription_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_alert_recipients
    ADD CONSTRAINT test_alert_recipients_test_alert_id_subscription_id_key UNIQUE (test_alert_id, subscription_id);


--
-- Name: test_alerts test_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_alerts
    ADD CONSTRAINT test_alerts_pkey PRIMARY KEY (id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: watchlists watchlists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watchlists
    ADD CONSTRAINT watchlists_pkey PRIMARY KEY (user_id, cik);


--
-- Name: alert_events_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_events_batch ON public.alert_events USING btree (batch_key) WHERE (batch_key IS NOT NULL);


--
-- Name: alert_events_digest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_events_digest ON public.alert_events USING btree (subscription_id) WHERE (status = 'digest'::text);


--
-- Name: alert_events_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_events_item ON public.alert_events USING btree (item_type, item_ref);


--
-- Name: alert_events_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_events_queue ON public.alert_events USING btree (next_attempt_at) WHERE (status = 'queued'::text);


--
-- Name: alert_events_sending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_events_sending ON public.alert_events USING btree (next_attempt_at) WHERE (status = 'sending'::text);


--
-- Name: alert_subscriptions_address; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_subscriptions_address ON public.alert_subscriptions USING btree (address);


--
-- Name: alert_subscriptions_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_subscriptions_batch ON public.alert_subscriptions USING btree (confirm_batch) WHERE (confirm_batch IS NOT NULL);


--
-- Name: alert_subscriptions_company_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_subscriptions_company_active ON public.alert_subscriptions USING btree (cik) WHERE (status = 'active'::text);


--
-- Name: alert_subscriptions_legacy_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_subscriptions_legacy_token ON public.alert_subscriptions USING btree (legacy_token) WHERE (legacy_token IS NOT NULL);


--
-- Name: alert_subscriptions_legacy_tokens; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_subscriptions_legacy_tokens ON public.alert_subscriptions USING gin (legacy_tokens);


--
-- Name: alert_subscriptions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX alert_subscriptions_user ON public.alert_subscriptions USING btree (user_id) WHERE (user_id IS NOT NULL);


--
-- Name: broadcasts_import_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX broadcasts_import_key ON public.broadcasts USING btree (imported_from, legacy_id) WHERE (imported_from IS NOT NULL);


--
-- Name: broadcasts_open; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX broadcasts_open ON public.broadcasts USING btree (id) WHERE (status = ANY (ARRAY['queued'::text, 'sending'::text]));


--
-- Name: companies_facts_todo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX companies_facts_todo ON public.companies USING btree (facts_checked_at NULLS FIRST) WHERE tracked;


--
-- Name: companies_name_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX companies_name_lower ON public.companies USING btree (lower(name) text_pattern_ops);


--
-- Name: companies_profile_todo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX companies_profile_todo ON public.companies USING btree (profile_checked_at NULLS FIRST) WHERE tracked;


--
-- Name: companies_tracked; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX companies_tracked ON public.companies USING btree (cik) WHERE tracked;


--
-- Name: company_tickers_cik; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX company_tickers_cik ON public.company_tickers USING btree (cik);


--
-- Name: company_tickers_one_primary; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX company_tickers_one_primary ON public.company_tickers USING btree (cik) WHERE is_primary;


--
-- Name: digests_address; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX digests_address ON public.digests USING btree (address, created_at DESC);


--
-- Name: filings_category_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX filings_category_newest ON public.filings USING btree (category, accepted_at DESC) WHERE (category IS NOT NULL);


--
-- Name: filings_company_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX filings_company_newest ON public.filings USING btree (cik, accepted_at DESC);


--
-- Name: filings_detail_todo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX filings_detail_todo ON public.filings USING btree (accepted_at DESC) WHERE (detail_checked_at IS NULL);


--
-- Name: filings_form_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX filings_form_newest ON public.filings USING btree (form, accepted_at DESC);


--
-- Name: filings_match_todo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX filings_match_todo ON public.filings USING btree (accepted_at) WHERE (matched_at IS NULL);


--
-- Name: filings_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX filings_newest ON public.filings USING btree (accepted_at DESC);


--
-- Name: inquiries_import_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inquiries_import_key ON public.inquiries USING btree (imported_from, legacy_id) WHERE (imported_from IS NOT NULL);


--
-- Name: inquiries_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inquiries_newest ON public.inquiries USING btree (created_at DESC);


--
-- Name: login_tokens_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_tokens_email ON public.login_tokens USING btree (email, created_at DESC);


--
-- Name: news_companies_by_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX news_companies_by_company ON public.news_companies USING btree (cik, news_id);


--
-- Name: news_company_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX news_company_newest ON public.news USING btree (cik, published_at DESC);


--
-- Name: news_match_todo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX news_match_todo ON public.news USING btree (published_at) WHERE (matched_at IS NULL);


--
-- Name: news_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX news_newest ON public.news USING btree (published_at DESC);


--
-- Name: news_source_feed_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX news_source_feed_newest ON public.news USING btree (source, published_at DESC, ((id)::text) DESC);


--
-- Name: news_source_item_once; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX news_source_item_once ON public.news USING btree (source, source_item_id) WHERE (source_item_id IS NOT NULL);


--
-- Name: news_ticker_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX news_ticker_newest ON public.news USING btree (ticker, published_at DESC);


--
-- Name: news_url_once; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX news_url_once ON public.news USING btree (url) WHERE (source_item_id IS NULL);


--
-- Name: picks_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX picks_company ON public.picks USING btree (cik) WHERE (cik IS NOT NULL);


--
-- Name: picks_import_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX picks_import_key ON public.picks USING btree (imported_from, legacy_id) WHERE (imported_from IS NOT NULL);


--
-- Name: picks_match_todo; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX picks_match_todo ON public.picks USING btree (starts_at) WHERE ((matched_at IS NULL) AND (imported_from IS NULL));


--
-- Name: picks_posted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX picks_posted ON public.picks USING btree (posted_at DESC);


--
-- Name: picks_starts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX picks_starts ON public.picks USING btree (starts_at DESC);


--
-- Name: picks_ticker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX picks_ticker ON public.picks USING btree (ticker);


--
-- Name: rate_limits_old; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rate_limits_old ON public.rate_limits USING btree (window_start);


--
-- Name: sessions_expiry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_expiry ON public.sessions USING btree (expires_at);


--
-- Name: sessions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_user ON public.sessions USING btree (user_id);


--
-- Name: summary_jobs_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX summary_jobs_queue ON public.summary_jobs USING btree (next_attempt_at) WHERE (status = 'queued'::text);


--
-- Name: test_alert_recipients_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX test_alert_recipients_queue ON public.test_alert_recipients USING btree (next_attempt_at) WHERE (status = ANY (ARRAY['queued'::text, 'sending'::text]));


--
-- Name: users_display_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_display_name_unique ON public.users USING btree (lower(display_name)) WHERE (display_name IS NOT NULL);


--
-- Name: users_email_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_email_unique ON public.users USING btree (lower(email)) WHERE (email <> ''::text);


--
-- Name: watchlists_company; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX watchlists_company ON public.watchlists USING btree (cik);


--
-- Name: alert_subscriptions alert_subscriptions_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER alert_subscriptions_touch BEFORE UPDATE ON public.alert_subscriptions FOR EACH ROW EXECUTE FUNCTION public.alert_subscriptions_touch();


--
-- Name: picks picks_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER picks_no_delete BEFORE DELETE ON public.picks FOR EACH ROW EXECUTE FUNCTION public.prevent_pick_delete();


--
-- Name: admin_content_runs admin_content_runs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_content_runs
    ADD CONSTRAINT admin_content_runs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: alert_events alert_events_digest_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_events
    ADD CONSTRAINT alert_events_digest_fkey FOREIGN KEY (digest_id) REFERENCES public.digests(id);


--
-- Name: alert_events alert_events_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_events
    ADD CONSTRAINT alert_events_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.alert_subscriptions(id);


--
-- Name: alert_subscriptions alert_subscriptions_cik_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_subscriptions
    ADD CONSTRAINT alert_subscriptions_cik_fkey FOREIGN KEY (cik) REFERENCES public.companies(cik);


--
-- Name: alert_subscriptions alert_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_subscriptions
    ADD CONSTRAINT alert_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: benzinga_articles benzinga_articles_news_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.benzinga_articles
    ADD CONSTRAINT benzinga_articles_news_id_fkey FOREIGN KEY (news_id) REFERENCES public.news(id) ON DELETE CASCADE;


--
-- Name: broadcasts broadcasts_pick_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.broadcasts
    ADD CONSTRAINT broadcasts_pick_id_fkey FOREIGN KEY (pick_id) REFERENCES public.picks(id);


--
-- Name: company_tickers company_tickers_cik_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_tickers
    ADD CONSTRAINT company_tickers_cik_fkey FOREIGN KEY (cik) REFERENCES public.companies(cik) ON DELETE CASCADE;


--
-- Name: filings filings_cik_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.filings
    ADD CONSTRAINT filings_cik_fkey FOREIGN KEY (cik) REFERENCES public.companies(cik);


--
-- Name: fundamentals_snapshots fundamentals_snapshots_cik_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fundamentals_snapshots
    ADD CONSTRAINT fundamentals_snapshots_cik_fkey FOREIGN KEY (cik) REFERENCES public.companies(cik) ON DELETE CASCADE;


--
-- Name: news news_accession_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news
    ADD CONSTRAINT news_accession_fkey FOREIGN KEY (accession) REFERENCES public.filings(accession);


--
-- Name: news news_cik_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news
    ADD CONSTRAINT news_cik_fkey FOREIGN KEY (cik) REFERENCES public.companies(cik);


--
-- Name: news_companies news_companies_cik_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news_companies
    ADD CONSTRAINT news_companies_cik_fkey FOREIGN KEY (cik) REFERENCES public.companies(cik);


--
-- Name: news_companies news_companies_news_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news_companies
    ADD CONSTRAINT news_companies_news_id_fkey FOREIGN KEY (news_id) REFERENCES public.news(id) ON DELETE CASCADE;


--
-- Name: news news_source_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news
    ADD CONSTRAINT news_source_fkey FOREIGN KEY (source) REFERENCES public.news_sources(key);


--
-- Name: api_keys pick_api_keys_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT pick_api_keys_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: picks picks_cik_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.picks
    ADD CONSTRAINT picks_cik_fkey FOREIGN KEY (cik) REFERENCES public.companies(cik);


--
-- Name: sessions sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: summaries summaries_accession_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summaries
    ADD CONSTRAINT summaries_accession_fkey FOREIGN KEY (accession) REFERENCES public.filings(accession);


--
-- Name: summaries summaries_news_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summaries
    ADD CONSTRAINT summaries_news_id_fkey FOREIGN KEY (news_id) REFERENCES public.news(id);


--
-- Name: summary_jobs summary_jobs_accession_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summary_jobs
    ADD CONSTRAINT summary_jobs_accession_fkey FOREIGN KEY (accession) REFERENCES public.filings(accession) ON DELETE CASCADE;


--
-- Name: summary_jobs summary_jobs_news_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.summary_jobs
    ADD CONSTRAINT summary_jobs_news_id_fkey FOREIGN KEY (news_id) REFERENCES public.news(id) ON DELETE CASCADE;


--
-- Name: test_alert_recipients test_alert_recipients_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_alert_recipients
    ADD CONSTRAINT test_alert_recipients_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.alert_subscriptions(id);


--
-- Name: test_alert_recipients test_alert_recipients_test_alert_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_alert_recipients
    ADD CONSTRAINT test_alert_recipients_test_alert_id_fkey FOREIGN KEY (test_alert_id) REFERENCES public.test_alerts(id);


--
-- Name: test_alerts test_alerts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.test_alerts
    ADD CONSTRAINT test_alerts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: watchlists watchlists_cik_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watchlists
    ADD CONSTRAINT watchlists_cik_fkey FOREIGN KEY (cik) REFERENCES public.companies(cik);


--
-- Name: watchlists watchlists_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watchlists
    ADD CONSTRAINT watchlists_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_content_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_content_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: alert_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.alert_events ENABLE ROW LEVEL SECURITY;

--
-- Name: alert_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.alert_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: api_keys; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: article_x_drafts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.article_x_drafts ENABLE ROW LEVEL SECURITY;

--
-- Name: backfill_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.backfill_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: benzinga_articles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.benzinga_articles ENABLE ROW LEVEL SECURITY;

--
-- Name: broadcasts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.broadcasts ENABLE ROW LEVEL SECURITY;

--
-- Name: companies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;

--
-- Name: company_tickers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.company_tickers ENABLE ROW LEVEL SECURITY;

--
-- Name: digests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.digests ENABLE ROW LEVEL SECURITY;

--
-- Name: filings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.filings ENABLE ROW LEVEL SECURITY;

--
-- Name: fundamentals_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fundamentals_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: inquiries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inquiries ENABLE ROW LEVEL SECURITY;

--
-- Name: job_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.job_state ENABLE ROW LEVEL SECURITY;

--
-- Name: login_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.login_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: news; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.news ENABLE ROW LEVEL SECURITY;

--
-- Name: news_companies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.news_companies ENABLE ROW LEVEL SECURITY;

--
-- Name: news_sources; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.news_sources ENABLE ROW LEVEL SECURITY;

--
-- Name: picks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.picks ENABLE ROW LEVEL SECURITY;

--
-- Name: rate_limits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: summaries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.summaries ENABLE ROW LEVEL SECURITY;

--
-- Name: summary_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.summary_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: suppressions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.suppressions ENABLE ROW LEVEL SECURITY;

--
-- Name: test_alert_recipients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.test_alert_recipients ENABLE ROW LEVEL SECURITY;

--
-- Name: test_alerts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.test_alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

--
-- Name: watchlists; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.watchlists ENABLE ROW LEVEL SECURITY;

--
-- Name: FUNCTION alert_subscriptions_touch(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.alert_subscriptions_touch() FROM PUBLIC;


--
-- Name: FUNCTION prevent_pick_delete(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.prevent_pick_delete() FROM PUBLIC;

-- Do not inherit public access from database-specific default privileges.
REVOKE ALL ON TABLE
  public.admin_content_runs, public.alert_events, public.alert_subscriptions,
  public.api_keys, public.article_x_drafts, public.backfill_runs,
  public.benzinga_articles, public.broadcasts, public.companies,
  public.company_tickers, public.digests, public.filings,
  public.fundamentals_snapshots, public.inquiries, public.job_state,
  public.login_tokens, public.news, public.news_companies, public.news_sources,
  public.pick_api_keys, public.picks, public.rate_limits, public.sessions, public.summaries,
  public.summary_jobs, public.suppressions, public.test_alert_recipients,
  public.test_alerts, public.users, public.watchlists
FROM PUBLIC;

REVOKE ALL ON SEQUENCE
  public.alert_events_id_seq, public.alert_subscriptions_id_seq,
  public.backfill_runs_id_seq, public.broadcasts_id_seq, public.digests_id_seq,
  public.inquiries_id_seq, public.news_id_seq, public.summaries_id_seq,
  public.summary_jobs_id_seq, public.test_alert_recipients_id_seq,
  public.test_alerts_id_seq
FROM PUBLIC;


--
-- PostgreSQL database dump complete
--



-- Reference data required by ingestion.
insert into public.news_sources (key, name, enabled, can_store_body, can_summarize, terms_note) values
  ('sec',            'SEC.gov',         true,  true,  true,  'Press releases filed with the SEC as 8-K exhibits. Public domain.'),
  ('prnewswire',     'PR Newswire',     true,  false, false, 'Public RSS feed. Headline and link only until the feed terms are checked.'),
  ('businesswire',   'Business Wire',   true,  false, false, 'Public RSS feed. Headline and link only until the feed terms are checked.'),
  ('globenewswire',  'GlobeNewswire',   false, false, false, 'Feed refused automated readers in Nov 2026. Off until that changes.'),
  ('accessnewswire', 'ACCESS Newswire', false, false, false, 'Feed refused automated readers in Nov 2026. Off until that changes.'),
  ('benzinga',       'Benzinga',        false, false, false, 'Needs a licence or API agreement before it is switched on.'),
  ('stocktitan',     'Stock Titan',     false, false, false, 'Needs permission or a feed agreement before it is switched on.');
update public.news_sources
   set enabled = true,
       can_store_body = false,
       can_summarize = false,
       terms_note = 'Benzinga News API; headline and link ingestion enabled. Body storage and summarization remain off pending explicit permission.'
 where key = 'benzinga';
