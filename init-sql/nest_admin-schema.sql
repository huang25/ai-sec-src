CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

--
-- PostgreSQL database dump
--


-- Dumped from database version 16.15
-- Dumped by pg_dump version 16.15

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: platform; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA platform;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: update_updated_at_column(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: pi_artifacts; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_artifacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    path character varying(400) NOT NULL,
    size integer NOT NULL,
    sha256 character varying(64) NOT NULL,
    content text NOT NULL,
    object_key character varying(1024),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pi_artifacts_size_check CHECK (((size >= 0) AND (size <= 67108864)))
);


--
-- Name: pi_ext_systems; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_ext_systems (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    tenant_id character varying(100) NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    description character varying(500) DEFAULT ''::character varying NOT NULL,
    call_mode character varying(16) DEFAULT 'http_api'::character varying NOT NULL,
    config jsonb NOT NULL,
    egress_allowlist text[] DEFAULT '{}'::text[] NOT NULL,
    config_version integer DEFAULT 0 NOT NULL,
    config_hash character varying(64) DEFAULT ''::character varying NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: pi_ext_systems_id_seq; Type: SEQUENCE; Schema: platform; Owner: -
--

CREATE SEQUENCE platform.pi_ext_systems_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pi_ext_systems_id_seq; Type: SEQUENCE OWNED BY; Schema: platform; Owner: -
--

ALTER SEQUENCE platform.pi_ext_systems_id_seq OWNED BY platform.pi_ext_systems.id;


--
-- Name: pi_mcp_servers; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_mcp_servers (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    tenant_id character varying(100) NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    description character varying(500) DEFAULT ''::character varying NOT NULL,
    type character varying(16) DEFAULT 'http'::character varying NOT NULL,
    config jsonb NOT NULL,
    allowed_tools text[] DEFAULT '{}'::text[] NOT NULL,
    egress_allowlist text[] DEFAULT '{}'::text[] NOT NULL,
    config_version integer DEFAULT 0 NOT NULL,
    config_hash character varying(64) DEFAULT ''::character varying NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: pi_mcp_servers_id_seq; Type: SEQUENCE; Schema: platform; Owner: -
--

CREATE SEQUENCE platform.pi_mcp_servers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pi_mcp_servers_id_seq; Type: SEQUENCE OWNED BY; Schema: platform; Owner: -
--

ALTER SEQUENCE platform.pi_mcp_servers_id_seq OWNED BY platform.pi_mcp_servers.id;


--
-- Name: pi_resources; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_resources (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    tenant_id character varying(100) NOT NULL,
    kind character varying(32) DEFAULT 'netdisk'::character varying NOT NULL,
    user_id integer NOT NULL,
    object_key character varying(1024) NOT NULL,
    hash character varying(100) NOT NULL,
    size integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pi_run_events; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_run_events (
    id integer NOT NULL,
    run_id uuid NOT NULL,
    event_key character varying(160) NOT NULL,
    type character varying(60) NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pi_run_events_id_seq; Type: SEQUENCE; Schema: platform; Owner: -
--

CREATE SEQUENCE platform.pi_run_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pi_run_events_id_seq; Type: SEQUENCE OWNED BY; Schema: platform; Owner: -
--

ALTER SEQUENCE platform.pi_run_events_id_seq OWNED BY platform.pi_run_events.id;


--
-- Name: pi_runs; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_runs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id integer NOT NULL,
    tenant_id character varying(100) NOT NULL,
    workflow_name character varying(80) NOT NULL,
    workflow_version integer NOT NULL,
    task text NOT NULL,
    request_hash character varying(64) NOT NULL,
    idempotency_key character varying(120) NOT NULL,
    status character varying(20) DEFAULT 'queued'::character varying NOT NULL,
    model_ref character varying(160) NOT NULL,
    result jsonb,
    error text,
    authorization_snapshot jsonb NOT NULL,
    config_snapshot jsonb,
    dispatched_at timestamp with time zone,
    cancel_requested_at timestamp with time zone,
    execution_id uuid,
    lease_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    runtime_state_ref character varying(512),
    resume_count integer DEFAULT 0 NOT NULL,
    interrupted_at timestamp with time zone,
    interruption_code character varying(60),
    execution_budget jsonb,
    recovery_storage jsonb
);


--
-- Name: pi_secrets; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_secrets (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    tenant_id character varying(100) NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    kind character varying(20) DEFAULT 'bearer'::character varying NOT NULL,
    cipher text NOT NULL,
    fingerprint character varying(32) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: pi_secrets_id_seq; Type: SEQUENCE; Schema: platform; Owner: -
--

CREATE SEQUENCE platform.pi_secrets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pi_secrets_id_seq; Type: SEQUENCE OWNED BY; Schema: platform; Owner: -
--

ALTER SEQUENCE platform.pi_secrets_id_seq OWNED BY platform.pi_secrets.id;


--
-- Name: pi_skills; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_skills (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    tenant_id character varying(100) NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    description character varying(500) DEFAULT ''::character varying NOT NULL,
    content text NOT NULL,
    files jsonb DEFAULT '[]'::jsonb NOT NULL,
    content_hash character varying(64) NOT NULL,
    object_prefix character varying(512) DEFAULT ''::character varying NOT NULL,
    egress_allowlist text[] DEFAULT '{}'::text[] NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: pi_skills_id_seq; Type: SEQUENCE; Schema: platform; Owner: -
--

CREATE SEQUENCE platform.pi_skills_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pi_skills_id_seq; Type: SEQUENCE OWNED BY; Schema: platform; Owner: -
--

ALTER SEQUENCE platform.pi_skills_id_seq OWNED BY platform.pi_skills.id;


--
-- Name: pi_tool_executions; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_tool_executions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    logical_call_id character varying(160) NOT NULL,
    tool_name character varying(64) NOT NULL,
    tool_version character varying(64) NOT NULL,
    request_hash character varying(64) NOT NULL,
    status character varying(20) NOT NULL,
    owner_execution_id uuid NOT NULL,
    backend_ref jsonb,
    result_ref jsonb,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone
);


--
-- Name: pi_workflows; Type: TABLE; Schema: platform; Owner: -
--

CREATE TABLE platform.pi_workflows (
    id integer NOT NULL,
    tenant_id character varying(100) NOT NULL,
    name character varying(80) NOT NULL,
    version integer NOT NULL,
    description character varying(240) NOT NULL,
    definition jsonb NOT NULL,
    created_by integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pi_workflows_id_seq; Type: SEQUENCE; Schema: platform; Owner: -
--

CREATE SEQUENCE platform.pi_workflows_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pi_workflows_id_seq; Type: SEQUENCE OWNED BY; Schema: platform; Owner: -
--

ALTER SEQUENCE platform.pi_workflows_id_seq OWNED BY platform.pi_workflows.id;


--
-- Name: business_reference_data_change_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_reference_data_change_log (
    id integer NOT NULL,
    source_id uuid NOT NULL,
    row_id character varying(36),
    column_id character varying(36),
    action character varying(32) NOT NULL,
    before jsonb,
    after jsonb,
    operator_id integer DEFAULT 0 NOT NULL,
    operator_name character varying(64) DEFAULT ''::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: business_reference_data_change_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.business_reference_data_change_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: business_reference_data_change_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.business_reference_data_change_log_id_seq OWNED BY public.business_reference_data_change_log.id;


--
-- Name: business_reference_data_column; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_reference_data_column (
    id bigint NOT NULL,
    source_id uuid NOT NULL,
    label character varying(120) NOT NULL,
    label_key character varying(120) NOT NULL,
    aliases character varying(120)[] DEFAULT '{}'::character varying[] NOT NULL,
    ord integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    present boolean DEFAULT true NOT NULL,
    create_by integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted boolean DEFAULT false NOT NULL
);


--
-- Name: business_reference_data_column_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.business_reference_data_column ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.business_reference_data_column_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: business_reference_data_row; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_reference_data_row (
    id bigint NOT NULL,
    source_id uuid NOT NULL,
    ord integer DEFAULT 0 NOT NULL,
    cells jsonb DEFAULT '{}'::jsonb NOT NULL,
    origin character varying(8) DEFAULT 'file'::character varying NOT NULL,
    manual_columns character varying(64)[] DEFAULT '{}'::character varying[] NOT NULL,
    create_by integer DEFAULT 0 NOT NULL,
    update_by integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted boolean DEFAULT false NOT NULL
);


--
-- Name: business_reference_data_row_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_reference_data_row_history (
    id bigint NOT NULL,
    source_id uuid NOT NULL,
    row_id bigint NOT NULL,
    ord integer NOT NULL,
    cells jsonb NOT NULL,
    origin character varying(8) NOT NULL,
    manual_columns character varying(64)[] NOT NULL,
    create_by integer NOT NULL,
    update_by integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    archived_at timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
    archived_by integer NOT NULL,
    reason character varying(12) NOT NULL,
    batch_id uuid NOT NULL,
    CONSTRAINT business_reference_data_row_history_reason_check CHECK (((reason)::text = ANY ((ARRAY['delete'::character varying, 'reimport'::character varying, 'restore'::character varying])::text[])))
);


--
-- Name: business_reference_data_row_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.business_reference_data_row_history ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.business_reference_data_row_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: business_reference_data_row_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.business_reference_data_row ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.business_reference_data_row_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: business_reference_data_source; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_reference_data_source (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(100) NOT NULL,
    description character varying(500) DEFAULT ''::character varying NOT NULL,
    tags character varying(10)[] DEFAULT '{}'::character varying[] NOT NULL,
    row_count integer DEFAULT 0 NOT NULL,
    column_count integer DEFAULT 0 NOT NULL,
    import_lock_at timestamp with time zone,
    create_by integer DEFAULT 0 NOT NULL,
    update_by integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted boolean DEFAULT false NOT NULL,
    file_name character varying(400) DEFAULT ''::character varying NOT NULL,
    file_size integer DEFAULT 0 NOT NULL,
    file_mime character varying(120) DEFAULT ''::character varying NOT NULL,
    object_key character varying(1024) DEFAULT ''::character varying NOT NULL,
    checksum character varying(64) DEFAULT ''::character varying NOT NULL,
    imported_at timestamp with time zone,
    next_row_ord integer DEFAULT 0 NOT NULL
);


--
-- Name: business_reference_data_tag; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_reference_data_tag (
    id integer NOT NULL,
    tag character varying(10) NOT NULL,
    usage_count integer DEFAULT 0 NOT NULL,
    last_used_at timestamp with time zone,
    status character varying(12) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: business_reference_data_tag_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.business_reference_data_tag_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: business_reference_data_tag_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.business_reference_data_tag_id_seq OWNED BY public.business_reference_data_tag.id;


--
-- Name: doc_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_categories (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    name character varying(24) NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: doc_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.doc_categories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: doc_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.doc_categories_id_seq OWNED BY public.doc_categories.id;


--
-- Name: doc_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_executions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id integer NOT NULL,
    template_version_id uuid NOT NULL,
    created_by integer NOT NULL,
    run_id uuid,
    request_key character varying(120) NOT NULL,
    request_hash character varying(64) NOT NULL,
    input_hash character varying(64) NOT NULL,
    input jsonb DEFAULT '{}'::jsonb NOT NULL,
    materials jsonb DEFAULT '[]'::jsonb NOT NULL,
    status character varying(32) DEFAULT 'queued'::character varying NOT NULL,
    stage character varying(32) DEFAULT 'queued'::character varying NOT NULL,
    content jsonb,
    extraction_ref jsonb,
    validation jsonb,
    output_object_key character varying(1024),
    output_hash character varying(64),
    output_size integer DEFAULT 0 NOT NULL,
    content_hash character varying(64),
    error text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: doc_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_tasks (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    name character varying(200) NOT NULL,
    template_id integer,
    template_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    materials jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    status character varying(20) DEFAULT 'running'::character varying NOT NULL,
    result jsonb,
    error_message text DEFAULT ''::text NOT NULL,
    created_by integer NOT NULL,
    run_id uuid,
    material_resource_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    docx_object_key character varying(1024),
    docx_file_name character varying(400) DEFAULT ''::character varying NOT NULL,
    docx_size integer DEFAULT 0 NOT NULL,
    summary jsonb,
    template_version_id uuid,
    active_execution_id uuid,
    stage character varying(32) DEFAULT 'queued'::character varying NOT NULL,
    validation jsonb,
    output_hash character varying(64)
);


--
-- Name: doc_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.doc_tasks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: doc_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.doc_tasks_id_seq OWNED BY public.doc_tasks.id;


--
-- Name: doc_template_compile_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_template_compile_executions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id integer NOT NULL,
    created_by integer NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    run_id uuid,
    source_object_key character varying(1024) NOT NULL,
    source_hash character varying(64) NOT NULL,
    overrides jsonb DEFAULT '[]'::jsonb NOT NULL,
    status character varying(32) DEFAULT 'queued'::character varying NOT NULL,
    template_version_id uuid,
    validation jsonb,
    error text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    analysis jsonb,
    review jsonb
);


--
-- Name: doc_template_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_template_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id integer NOT NULL,
    version integer NOT NULL,
    source_object_key character varying(1024) NOT NULL,
    source_hash character varying(64) NOT NULL,
    engine_version character varying(80) NOT NULL,
    contract jsonb NOT NULL,
    validation jsonb NOT NULL,
    preview_object_key character varying(1024),
    created_by integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: doc_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_templates (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    name character varying(50) NOT NULL,
    category character varying(24) NOT NULL,
    description character varying(200) DEFAULT ''::character varying NOT NULL,
    headings jsonb DEFAULT '[]'::jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    "fileName" character varying(200) DEFAULT ''::character varying NOT NULL,
    object_key character varying(255) DEFAULT ''::character varying NOT NULL,
    created_by integer NOT NULL,
    addr_map jsonb DEFAULT '{}'::jsonb NOT NULL,
    addr_params jsonb DEFAULT '[]'::jsonb NOT NULL,
    file_name character varying(400) DEFAULT ''::character varying NOT NULL,
    file_size integer DEFAULT 0 NOT NULL,
    hash character varying(64) DEFAULT ''::character varying NOT NULL,
    placeholders jsonb DEFAULT '[]'::jsonb NOT NULL,
    write_types jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(20) DEFAULT 'enabled'::character varying NOT NULL,
    compile_status character varying(20) DEFAULT 'uncompiled'::character varying NOT NULL,
    compiled_version_id uuid,
    compile_report jsonb
);


--
-- Name: doc_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.doc_templates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: doc_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.doc_templates_id_seq OWNED BY public.doc_templates.id;


--
-- Name: ds_change_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ds_change_log (
    id integer NOT NULL,
    source_id uuid NOT NULL,
    version_id uuid,
    row_id uuid,
    column_id uuid,
    action character varying(32) NOT NULL,
    before jsonb,
    after jsonb,
    operator_id integer DEFAULT 0 NOT NULL,
    operator_name character varying(64) DEFAULT ''::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ds_change_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ds_change_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ds_change_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ds_change_log_id_seq OWNED BY public.ds_change_log.id;


--
-- Name: ds_column; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ds_column (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_id uuid NOT NULL,
    label character varying(120) NOT NULL,
    label_key character varying(120) NOT NULL,
    aliases character varying(120)[] DEFAULT '{}'::character varying[] NOT NULL,
    ord integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    present boolean DEFAULT true NOT NULL,
    first_version_no integer DEFAULT 1 NOT NULL,
    create_by integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted boolean DEFAULT false NOT NULL
);


--
-- Name: ds_reference; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ds_reference (
    id integer NOT NULL,
    source_id uuid NOT NULL,
    row_id uuid,
    business_key character varying(200) DEFAULT ''::character varying NOT NULL,
    ref_type character varying(40) NOT NULL,
    ref_id character varying(64) NOT NULL,
    ref_name character varying(200) DEFAULT ''::character varying NOT NULL,
    create_by integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ds_reference_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ds_reference_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ds_reference_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ds_reference_id_seq OWNED BY public.ds_reference.id;


--
-- Name: ds_row; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ds_row (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_id uuid NOT NULL,
    version_id uuid NOT NULL,
    ord integer DEFAULT 0 NOT NULL,
    business_key character varying(200) DEFAULT ''::character varying NOT NULL,
    business_key_norm character varying(200) DEFAULT ''::character varying NOT NULL,
    cells jsonb DEFAULT '{}'::jsonb NOT NULL,
    origin character varying(8) DEFAULT 'file'::character varying NOT NULL,
    manual_columns character varying(64)[] DEFAULT '{}'::character varying[] NOT NULL,
    row_status character varying(12) DEFAULT 'active'::character varying NOT NULL,
    create_by integer DEFAULT 0 NOT NULL,
    update_by integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted boolean DEFAULT false NOT NULL
);


--
-- Name: ds_source; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ds_source (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    description character varying(500) DEFAULT ''::character varying NOT NULL,
    tags character varying(10)[] DEFAULT '{}'::character varying[] NOT NULL,
    status character varying(16) DEFAULT 'active'::character varying NOT NULL,
    business_key_column_id uuid,
    current_version_id uuid,
    row_count integer DEFAULT 0 NOT NULL,
    column_count integer DEFAULT 0 NOT NULL,
    version_count integer DEFAULT 0 NOT NULL,
    ref_count integer DEFAULT 0 NOT NULL,
    import_lock_at timestamp with time zone,
    create_by integer DEFAULT 0 NOT NULL,
    update_by integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted boolean DEFAULT false NOT NULL
);


--
-- Name: ds_source_version; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ds_source_version (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_id uuid NOT NULL,
    version_no integer NOT NULL,
    import_mode character varying(16) NOT NULL,
    file_name character varying(400) NOT NULL,
    file_size integer DEFAULT 0 NOT NULL,
    file_mime character varying(120) DEFAULT ''::character varying NOT NULL,
    object_key character varying(1024) DEFAULT ''::character varying NOT NULL,
    checksum character varying(64) DEFAULT ''::character varying NOT NULL,
    row_count integer DEFAULT 0 NOT NULL,
    column_count integer DEFAULT 0 NOT NULL,
    summary jsonb,
    remark character varying(500) DEFAULT ''::character varying NOT NULL,
    create_by integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ds_tag; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ds_tag (
    id integer NOT NULL,
    tag character varying(10) NOT NULL,
    usage_count integer DEFAULT 0 NOT NULL,
    last_used_at timestamp with time zone,
    status character varying(12) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ds_tag_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ds_tag_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ds_tag_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ds_tag_id_seq OWNED BY public.ds_tag.id;


--
-- Name: ds_version_column; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ds_version_column (
    version_id uuid NOT NULL,
    column_id uuid NOT NULL,
    label character varying(120) NOT NULL,
    ord integer DEFAULT 0 NOT NULL
);


--
-- Name: file_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.file_config (
    id integer NOT NULL,
    singleton smallint DEFAULT 1 NOT NULL,
    path_prefix character varying(64) DEFAULT '/files'::character varying NOT NULL,
    access_domain character varying(255),
    access_port integer,
    storage_root character varying(255) DEFAULT 'ai-sec'::character varying NOT NULL,
    public_base_url character varying(500),
    cdn_base_url character varying(500),
    max_file_size bigint DEFAULT 104857600 NOT NULL,
    allowed_file_types text,
    single_file_quota bigint,
    total_quota bigint,
    retention_days integer,
    cleanup_strategy character varying(32) DEFAULT 'none'::character varying NOT NULL,
    auth_required boolean DEFAULT true NOT NULL,
    thumbnail_enabled boolean DEFAULT false NOT NULL,
    thumbnail_width integer DEFAULT 200 NOT NULL,
    thumbnail_height integer DEFAULT 200 NOT NULL,
    watermark_enabled boolean DEFAULT false NOT NULL,
    watermark_text character varying(255),
    watermark_opacity integer DEFAULT 30 NOT NULL,
    watermark_position character varying(32) DEFAULT 'bottom-right'::character varying NOT NULL,
    concurrent_uploads integer DEFAULT 3 NOT NULL,
    default_bucket character varying(128),
    namespace character varying(128) DEFAULT 'netdisk'::character varying NOT NULL,
    access_log_enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: file_config_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.file_config_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: file_config_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.file_config_id_seq OWNED BY public.file_config.id;


--
-- Name: gw_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gw_accounts (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    "userId" integer NOT NULL,
    newapi_user_id integer NOT NULL,
    newapi_username character varying NOT NULL,
    username character varying,
    display_name character varying,
    group_name character varying DEFAULT 'default'::character varying NOT NULL,
    init_status character varying DEFAULT 'pending'::character varying NOT NULL,
    init_error text,
    init_at timestamp with time zone,
    internal_token_id integer,
    na_status smallint DEFAULT '1'::smallint NOT NULL
);


--
-- Name: gw_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gw_accounts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gw_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gw_accounts_id_seq OWNED BY public.gw_accounts.id;


--
-- Name: gw_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gw_audit_logs (
    id integer NOT NULL,
    operator_id integer DEFAULT 0 NOT NULL,
    operator_name character varying(100) NOT NULL,
    source character varying(16) DEFAULT 'user'::character varying NOT NULL,
    category character varying(32) NOT NULL,
    action character varying(32) NOT NULL,
    target_type character varying(32) NOT NULL,
    target_id character varying(128) NOT NULL,
    target_name character varying(200) NOT NULL,
    target_user_id integer,
    target_user_name character varying(100),
    summary character varying(500) NOT NULL,
    reason text,
    before_data jsonb,
    after_data jsonb,
    ip character varying(50),
    user_agent character varying(500),
    request_id character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: gw_audit_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gw_audit_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gw_audit_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gw_audit_logs_id_seq OWNED BY public.gw_audit_logs.id;


--
-- Name: gw_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gw_keys (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    user_id integer NOT NULL,
    newapi_user_id integer NOT NULL,
    newapi_token_id integer NOT NULL,
    name character varying NOT NULL,
    scene character varying DEFAULT 'user'::character varying NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    fingerprint character varying NOT NULL,
    status character varying DEFAULT 'active'::character varying NOT NULL,
    quota_limit bigint,
    unlimited boolean DEFAULT true NOT NULL,
    expired_at timestamp with time zone,
    allow_ips text,
    model_scope text,
    rotated_from integer,
    revoked_at timestamp with time zone,
    revoked_by integer,
    create_meta jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: gw_keys_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gw_keys_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gw_keys_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gw_keys_id_seq OWNED BY public.gw_keys.id;


--
-- Name: gw_model_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gw_model_grants (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    subject_type character varying(16) NOT NULL,
    subject_id integer NOT NULL,
    model_id integer NOT NULL,
    granted_by integer NOT NULL,
    note text,
    expires_at timestamp with time zone,
    status character varying DEFAULT 'active'::character varying NOT NULL
);


--
-- Name: gw_model_grants_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gw_model_grants_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gw_model_grants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gw_model_grants_id_seq OWNED BY public.gw_model_grants.id;


--
-- Name: gw_models; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gw_models (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    display_name character varying NOT NULL,
    channel_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    upstream_map jsonb,
    vendor character varying,
    capabilities jsonb DEFAULT '{}'::jsonb NOT NULL,
    description text,
    context_window integer,
    price jsonb,
    status character varying DEFAULT 'draft'::character varying NOT NULL,
    created_by integer NOT NULL
);


--
-- Name: gw_models_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gw_models_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gw_models_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gw_models_id_seq OWNED BY public.gw_models.id;


--
-- Name: gw_test_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gw_test_records (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    channel_id integer NOT NULL,
    test_type character varying(32) NOT NULL,
    result character varying NOT NULL,
    latency_ms integer,
    detail jsonb,
    tested_by integer NOT NULL,
    tested_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: gw_test_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gw_test_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gw_test_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gw_test_records_id_seq OWNED BY public.gw_test_records.id;


--
-- Name: mcp_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mcp_credentials (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    user_id integer NOT NULL,
    secret_hash character varying(128) NOT NULL,
    fingerprint character varying(32) NOT NULL,
    status character varying DEFAULT 'active'::character varying NOT NULL,
    last_used_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL
);


--
-- Name: mcp_credentials_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.mcp_credentials_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: mcp_credentials_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.mcp_credentials_id_seq OWNED BY public.mcp_credentials.id;


--
-- Name: mcp_gateway_role_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mcp_gateway_role_grants (
    id integer NOT NULL,
    tool_id integer NOT NULL,
    role_id integer NOT NULL,
    granted_by integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: mcp_gateway_role_grants_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.mcp_gateway_role_grants_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: mcp_gateway_role_grants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.mcp_gateway_role_grants_id_seq OWNED BY public.mcp_gateway_role_grants.id;


--
-- Name: mcp_gateway_tools; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mcp_gateway_tools (
    id integer NOT NULL,
    system_id integer NOT NULL,
    remote_name text NOT NULL,
    public_name text NOT NULL,
    definition jsonb NOT NULL,
    tool_contract_hash character varying(64) NOT NULL,
    connection_hash character varying(64) NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    reviewed_by integer,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: mcp_gateway_tools_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.mcp_gateway_tools_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: mcp_gateway_tools_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.mcp_gateway_tools_id_seq OWNED BY public.mcp_gateway_tools.id;


--
-- Name: mcp_usage_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mcp_usage_logs (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    user_id integer NOT NULL,
    action text NOT NULL,
    result character varying(32) NOT NULL,
    detail character varying(255),
    source character varying(24),
    trace_id uuid,
    system_id integer,
    system_code character varying(80),
    tool_id integer,
    remote_name text,
    duration_ms integer,
    error_code character varying(40)
);


--
-- Name: mcp_usage_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.mcp_usage_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: mcp_usage_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.mcp_usage_logs_id_seq OWNED BY public.mcp_usage_logs.id;


--
-- Name: migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: netdisk_file; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.netdisk_file (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    path character varying(512) NOT NULL,
    type character varying(10) NOT NULL,
    size bigint,
    uploader_id integer,
    put_time timestamp with time zone
);


--
-- Name: netdisk_file_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.netdisk_file_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: netdisk_file_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.netdisk_file_id_seq OWNED BY public.netdisk_file.id;


--
-- Name: netdisk_file_permission; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.netdisk_file_permission (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    path character varying(512) NOT NULL,
    type character varying(10) NOT NULL,
    role_id integer NOT NULL,
    can_read boolean DEFAULT false NOT NULL,
    can_update boolean DEFAULT false NOT NULL,
    can_delete boolean DEFAULT false NOT NULL,
    can_move boolean DEFAULT false NOT NULL
);


--
-- Name: netdisk_file_permission_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.netdisk_file_permission_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: netdisk_file_permission_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.netdisk_file_permission_id_seq OWNED BY public.netdisk_file_permission.id;


--
-- Name: netdisk_file_review; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.netdisk_file_review (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    name character varying(255) NOT NULL,
    target_path character varying(512) DEFAULT ''::character varying NOT NULL,
    review_key character varying(1024) NOT NULL,
    size bigint,
    mime_type character varying(255),
    uploader_id integer NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    reviewer_id integer,
    review_remark character varying(255),
    reviewed_at timestamp with time zone
);


--
-- Name: netdisk_file_review_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.netdisk_file_review_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: netdisk_file_review_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.netdisk_file_review_id_seq OWNED BY public.netdisk_file_review.id;


--
-- Name: pharmacy_drug_fields; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pharmacy_drug_fields (
    id integer NOT NULL,
    tenant_id character varying(100) NOT NULL,
    drug_id character varying(80) NOT NULL,
    field_code character varying(40) NOT NULL,
    field_label character varying(40) NOT NULL,
    field_group character varying(20) NOT NULL,
    field_value text,
    ocr_status character varying(10) DEFAULT 'missing'::character varying NOT NULL,
    ocr_page smallint,
    ocr_bbox jsonb,
    ocr_method character varying(40),
    value_source character varying(10) DEFAULT '识别'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    field_type character varying(20) DEFAULT 'input'::character varying NOT NULL,
    field_order integer DEFAULT 0 NOT NULL,
    required boolean DEFAULT false NOT NULL,
    field_span smallint,
    placeholder character varying(200),
    field_props jsonb,
    field_options jsonb,
    group_label character varying(40),
    group_order smallint
);


--
-- Name: pharmacy_drug_fields_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.pharmacy_drug_fields_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pharmacy_drug_fields_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.pharmacy_drug_fields_id_seq OWNED BY public.pharmacy_drug_fields.id;


--
-- Name: pharmacy_drugs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pharmacy_drugs (
    id character varying(80) NOT NULL,
    tenant_id character varying(100) NOT NULL,
    name character varying(300) NOT NULL,
    status character varying(20) NOT NULL,
    source_file_name character varying(500) DEFAULT ''::character varying NOT NULL,
    created_by integer,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    file_size bigint,
    file_key character varying(512),
    pages smallint DEFAULT '1'::smallint NOT NULL,
    node character varying(20) DEFAULT 'goods'::character varying NOT NULL,
    ocr_draft_key character varying(512),
    ocr_error text,
    review_hints jsonb,
    pi_run_id character varying(36),
    recognized_at timestamp with time zone,
    form_linkages jsonb,
    form_data jsonb,
    deleted_at timestamp with time zone,
    deleted_by integer
);


--
-- Name: pharmacy_materials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pharmacy_materials (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    tenant_id character varying(100) NOT NULL,
    drug_id character varying(80) NOT NULL,
    name character varying(400) NOT NULL,
    extension character varying(16) NOT NULL,
    mime_type character varying(120) NOT NULL,
    size_bytes integer NOT NULL,
    category character varying(40) DEFAULT ''::character varying NOT NULL,
    object_key character varying(1024) NOT NULL,
    checksum_sha256 character varying(64),
    uploaded_by integer NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by integer
);


--
-- Name: pharmacy_materials_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.pharmacy_materials_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pharmacy_materials_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.pharmacy_materials_id_seq OWNED BY public.pharmacy_materials.id;


--
-- Name: pharmacy_prescriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pharmacy_prescriptions (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    run_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    object_key character varying(1024) NOT NULL,
    file_name character varying(400) DEFAULT ''::character varying NOT NULL,
    status character varying(20) DEFAULT 'running'::character varying NOT NULL,
    item_count smallint,
    result jsonb,
    error text,
    created_by integer NOT NULL
);


--
-- Name: pharmacy_prescriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.pharmacy_prescriptions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pharmacy_prescriptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.pharmacy_prescriptions_id_seq OWNED BY public.pharmacy_prescriptions.id;


--
-- Name: pharmacy_review_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pharmacy_review_logs (
    id integer NOT NULL,
    tenant_id character varying(100) NOT NULL,
    drug_id character varying(80) NOT NULL,
    node character varying(20) NOT NULL,
    action character varying(10) NOT NULL,
    operator_id integer NOT NULL,
    comment text,
    field_snapshot jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: pharmacy_review_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.pharmacy_review_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pharmacy_review_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.pharmacy_review_logs_id_seq OWNED BY public.pharmacy_review_logs.id;


--
-- Name: sys_audit_dept_scope; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_audit_dept_scope (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    auditor_id integer NOT NULL,
    dept_id integer NOT NULL,
    status smallint DEFAULT '1'::smallint NOT NULL
);


--
-- Name: sys_audit_dept_scope_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_audit_dept_scope_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_audit_dept_scope_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_audit_dept_scope_id_seq OWNED BY public.sys_audit_dept_scope.id;


--
-- Name: sys_captcha_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_captcha_log (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    user_id integer,
    account character varying,
    code character varying,
    provider character varying
);


--
-- Name: sys_captcha_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_captcha_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_captcha_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_captcha_log_id_seq OWNED BY public.sys_captcha_log.id;


--
-- Name: sys_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_config (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    name character varying(50) NOT NULL,
    key character varying(50) NOT NULL,
    value character varying,
    remark character varying
);


--
-- Name: sys_config_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_config_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_config_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_config_id_seq OWNED BY public.sys_config.id;


--
-- Name: sys_datasource; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_datasource (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    create_by integer,
    update_by integer,
    code character varying(64) NOT NULL,
    name character varying(128) NOT NULL,
    status character varying(16) DEFAULT 'active'::character varying NOT NULL,
    db_type character varying(16),
    host character varying(255),
    port integer,
    db_name character varying(128),
    username character varying(128),
    password_fingerprint character varying(32),
    read_write character varying(50) DEFAULT 'readonly'::character varying NOT NULL,
    pool_max integer DEFAULT 5 NOT NULL,
    remark character varying(512),
    last_test_at timestamp without time zone,
    last_test_status character varying(20),
    last_test_message character varying(255),
    password_enc character varying(512)
);


--
-- Name: sys_datasource_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_datasource_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_datasource_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_datasource_id_seq OWNED BY public.sys_datasource.id;


--
-- Name: sys_dept; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_dept (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    create_by integer,
    update_by integer,
    name character varying NOT NULL,
    "orderNo" integer DEFAULT 0,
    mpath character varying DEFAULT ''::character varying,
    "parentId" integer
);


--
-- Name: sys_dept_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_dept_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_dept_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_dept_id_seq OWNED BY public.sys_dept.id;


--
-- Name: sys_dict_item; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_dict_item (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    create_by integer,
    update_by integer,
    label character varying(50) NOT NULL,
    value character varying(50) NOT NULL,
    "orderNo" integer,
    status smallint DEFAULT '1'::smallint NOT NULL,
    remark character varying,
    type_id integer
);


--
-- Name: sys_dict_item_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_dict_item_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_dict_item_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_dict_item_id_seq OWNED BY public.sys_dict_item.id;


--
-- Name: sys_dict_type; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_dict_type (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    create_by integer,
    update_by integer,
    name character varying(50) NOT NULL,
    code character varying(50) NOT NULL,
    status smallint DEFAULT '1'::smallint NOT NULL,
    remark character varying
);


--
-- Name: sys_dict_type_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_dict_type_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_dict_type_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_dict_type_id_seq OWNED BY public.sys_dict_type.id;


--
-- Name: sys_ds_capability_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_ds_capability_config (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    create_by integer,
    update_by integer,
    datasource_id integer NOT NULL,
    capability_code character varying(64) NOT NULL,
    name character varying(128) NOT NULL,
    description character varying(1024),
    input_schema jsonb,
    output_columns jsonb,
    mask_columns jsonb,
    sql_text text,
    status character varying(16) DEFAULT 'active'::character varying NOT NULL,
    remark character varying(512)
);


--
-- Name: sys_ds_capability_config_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_ds_capability_config_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_ds_capability_config_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_ds_capability_config_id_seq OWNED BY public.sys_ds_capability_config.id;


--
-- Name: sys_ds_role_capability; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_ds_role_capability (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    role_id integer NOT NULL,
    capability_code character varying(64) NOT NULL
);


--
-- Name: sys_ds_role_capability_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_ds_role_capability_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_ds_role_capability_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_ds_role_capability_id_seq OWNED BY public.sys_ds_role_capability.id;


--
-- Name: sys_enterprise_config_scheme; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_enterprise_config_scheme (
    id integer NOT NULL,
    name character varying(50) NOT NULL,
    config_json text NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_builtin boolean DEFAULT false NOT NULL
);


--
-- Name: sys_enterprise_config_scheme_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_enterprise_config_scheme_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_enterprise_config_scheme_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_enterprise_config_scheme_id_seq OWNED BY public.sys_enterprise_config_scheme.id;


--
-- Name: sys_login_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_login_log (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    ip character varying,
    address character varying,
    provider character varying,
    ua character varying(500),
    user_id integer
);


--
-- Name: sys_login_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_login_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_login_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_login_log_id_seq OWNED BY public.sys_login_log.id;


--
-- Name: sys_menu; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_menu (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    create_by integer,
    update_by integer,
    parent_id integer,
    name character varying NOT NULL,
    path character varying,
    permission character varying,
    type smallint DEFAULT '0'::smallint NOT NULL,
    icon character varying DEFAULT ''::character varying,
    order_no integer DEFAULT 0,
    component character varying,
    is_ext boolean DEFAULT false NOT NULL,
    ext_open_mode smallint DEFAULT '1'::smallint NOT NULL,
    keep_alive smallint DEFAULT '1'::smallint NOT NULL,
    show smallint DEFAULT '1'::smallint NOT NULL,
    active_menu character varying,
    status smallint DEFAULT '1'::smallint NOT NULL
);


--
-- Name: sys_menu_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_menu_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_menu_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_menu_id_seq OWNED BY public.sys_menu.id;


--
-- Name: sys_operation_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_operation_log (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    source character varying(20) DEFAULT 'platform'::character varying NOT NULL,
    operator_id integer NOT NULL,
    operator_name character varying(100),
    target_user_id integer,
    target_user_name character varying(100),
    module character varying(50) NOT NULL,
    action character varying(50) NOT NULL,
    target_type character varying(50),
    target_id character varying(128),
    target_name character varying(200),
    summary character varying(500),
    detail jsonb,
    result character varying(20) DEFAULT 'success'::character varying NOT NULL,
    error_msg text,
    ip character varying(50),
    ua character varying(500),
    request_id character varying(64),
    event_id character varying(64),
    task_id character varying(64)
);


--
-- Name: sys_operation_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_operation_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_operation_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_operation_log_id_seq OWNED BY public.sys_operation_log.id;


--
-- Name: sys_role; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_role (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    create_by integer,
    update_by integer,
    name character varying(50) NOT NULL,
    value character varying NOT NULL,
    remark character varying,
    status smallint DEFAULT '1'::smallint,
    "default" boolean
);


--
-- Name: sys_role_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_role_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_role_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_role_id_seq OWNED BY public.sys_role.id;


--
-- Name: sys_role_menus; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_role_menus (
    role_id integer NOT NULL,
    menu_id integer NOT NULL
);


--
-- Name: sys_task; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_task (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    name character varying(50) NOT NULL,
    service character varying NOT NULL,
    type smallint DEFAULT '0'::smallint NOT NULL,
    status smallint DEFAULT '1'::smallint NOT NULL,
    start_time timestamp without time zone,
    end_time timestamp without time zone,
    "limit" integer DEFAULT 0,
    cron character varying,
    every integer,
    data text,
    job_opts text,
    remark character varying
);


--
-- Name: sys_task_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_task_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_task_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_task_id_seq OWNED BY public.sys_task.id;


--
-- Name: sys_task_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_task_log (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    status smallint DEFAULT '0'::smallint NOT NULL,
    detail text,
    consume_time integer DEFAULT 0,
    task_id integer
);


--
-- Name: sys_task_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_task_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_task_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_task_log_id_seq OWNED BY public.sys_task_log.id;


--
-- Name: sys_user; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_user (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    username character varying NOT NULL,
    password character varying NOT NULL,
    psalt character varying(32) NOT NULL,
    nickname character varying,
    avatar character varying,
    qq character varying,
    email character varying,
    phone character varying,
    remark character varying,
    status smallint DEFAULT '1'::smallint,
    dept_id integer,
    is_auditor smallint DEFAULT '0'::smallint
);


--
-- Name: sys_user_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sys_user_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sys_user_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sys_user_id_seq OWNED BY public.sys_user.id;


--
-- Name: sys_user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sys_user_roles (
    user_id integer NOT NULL,
    role_id integer NOT NULL
);


--
-- Name: teaching_operation_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.teaching_operation_logs (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    type character varying(40) NOT NULL,
    created_by integer NOT NULL,
    actor_name character varying(50) DEFAULT ''::character varying NOT NULL,
    result character varying(20) DEFAULT 'success'::character varying NOT NULL,
    scope character varying(20) DEFAULT 'course'::character varying NOT NULL,
    name character varying(200) DEFAULT ''::character varying NOT NULL,
    target_id character varying(40),
    targets jsonb DEFAULT '[]'::jsonb NOT NULL,
    detail text
);


--
-- Name: teaching_operation_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.teaching_operation_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: teaching_operation_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.teaching_operation_logs_id_seq OWNED BY public.teaching_operation_logs.id;


--
-- Name: teaching_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.teaching_rules (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    name character varying(100) NOT NULL,
    code character varying(40),
    mode character varying(20) NOT NULL,
    dimensions jsonb,
    text text,
    is_builtin boolean DEFAULT false NOT NULL,
    created_by integer DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'published'::character varying NOT NULL
);


--
-- Name: teaching_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.teaching_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: teaching_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.teaching_rules_id_seq OWNED BY public.teaching_rules.id;


--
-- Name: teaching_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.teaching_tasks (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    run_id uuid,
    resource_id uuid,
    object_key character varying(1024),
    title character varying(200) NOT NULL,
    course character varying(100) NOT NULL,
    teacher character varying(50) NOT NULL,
    subject character varying(40) NOT NULL,
    stage character varying(20) DEFAULT ''::character varying NOT NULL,
    grade character varying(20) DEFAULT ''::character varying NOT NULL,
    classroom character varying(100) DEFAULT ''::character varying NOT NULL,
    teaching_date date,
    media_type character varying(10) DEFAULT 'audio'::character varying NOT NULL,
    file_name character varying(400) DEFAULT ''::character varying NOT NULL,
    file_size character varying(20) DEFAULT ''::character varying NOT NULL,
    duration character varying(20) DEFAULT '待解析'::character varying NOT NULL,
    template_id character varying(40) DEFAULT 'record'::character varying NOT NULL,
    rule_snapshot jsonb,
    transcription_status character varying(20) DEFAULT 'queued'::character varying NOT NULL,
    transcript_txt_key character varying(1024),
    frames jsonb DEFAULT '[]'::jsonb NOT NULL,
    status character varying(20) DEFAULT 'queued'::character varying NOT NULL,
    result jsonb,
    error text,
    report jsonb,
    awaiting_review boolean DEFAULT false NOT NULL,
    created_by integer NOT NULL
);


--
-- Name: teaching_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.teaching_tasks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: teaching_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.teaching_tasks_id_seq OWNED BY public.teaching_tasks.id;


--
-- Name: todo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.todo (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    value character varying NOT NULL,
    status smallint DEFAULT '0'::smallint NOT NULL,
    user_id integer
);


--
-- Name: todo_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.todo_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: todo_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.todo_id_seq OWNED BY public.todo.id;


--
-- Name: tool_storage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tool_storage (
    id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    name character varying(200) NOT NULL,
    "fileName" character varying(200),
    ext_name character varying,
    path character varying NOT NULL,
    type character varying,
    size character varying,
    user_id integer
);


--
-- Name: tool_storage_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tool_storage_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tool_storage_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tool_storage_id_seq OWNED BY public.tool_storage.id;


--
-- Name: user_access_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_access_tokens (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    value character varying(500) NOT NULL,
    expired_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    user_id integer
);


--
-- Name: user_refresh_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_refresh_tokens (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    value character varying(500) NOT NULL,
    expired_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    "accessTokenId" uuid
);


--
-- Name: pi_ext_systems id; Type: DEFAULT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_ext_systems ALTER COLUMN id SET DEFAULT nextval('platform.pi_ext_systems_id_seq'::regclass);


--
-- Name: pi_mcp_servers id; Type: DEFAULT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_mcp_servers ALTER COLUMN id SET DEFAULT nextval('platform.pi_mcp_servers_id_seq'::regclass);


--
-- Name: pi_run_events id; Type: DEFAULT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_run_events ALTER COLUMN id SET DEFAULT nextval('platform.pi_run_events_id_seq'::regclass);


--
-- Name: pi_secrets id; Type: DEFAULT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_secrets ALTER COLUMN id SET DEFAULT nextval('platform.pi_secrets_id_seq'::regclass);


--
-- Name: pi_skills id; Type: DEFAULT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_skills ALTER COLUMN id SET DEFAULT nextval('platform.pi_skills_id_seq'::regclass);


--
-- Name: pi_workflows id; Type: DEFAULT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_workflows ALTER COLUMN id SET DEFAULT nextval('platform.pi_workflows_id_seq'::regclass);


--
-- Name: business_reference_data_change_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_reference_data_change_log ALTER COLUMN id SET DEFAULT nextval('public.business_reference_data_change_log_id_seq'::regclass);


--
-- Name: business_reference_data_tag id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_reference_data_tag ALTER COLUMN id SET DEFAULT nextval('public.business_reference_data_tag_id_seq'::regclass);


--
-- Name: doc_categories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_categories ALTER COLUMN id SET DEFAULT nextval('public.doc_categories_id_seq'::regclass);


--
-- Name: doc_tasks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_tasks ALTER COLUMN id SET DEFAULT nextval('public.doc_tasks_id_seq'::regclass);


--
-- Name: doc_templates id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_templates ALTER COLUMN id SET DEFAULT nextval('public.doc_templates_id_seq'::regclass);


--
-- Name: ds_change_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_change_log ALTER COLUMN id SET DEFAULT nextval('public.ds_change_log_id_seq'::regclass);


--
-- Name: ds_reference id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_reference ALTER COLUMN id SET DEFAULT nextval('public.ds_reference_id_seq'::regclass);


--
-- Name: ds_tag id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_tag ALTER COLUMN id SET DEFAULT nextval('public.ds_tag_id_seq'::regclass);


--
-- Name: file_config id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.file_config ALTER COLUMN id SET DEFAULT nextval('public.file_config_id_seq'::regclass);


--
-- Name: gw_accounts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_accounts ALTER COLUMN id SET DEFAULT nextval('public.gw_accounts_id_seq'::regclass);


--
-- Name: gw_audit_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_audit_logs ALTER COLUMN id SET DEFAULT nextval('public.gw_audit_logs_id_seq'::regclass);


--
-- Name: gw_keys id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_keys ALTER COLUMN id SET DEFAULT nextval('public.gw_keys_id_seq'::regclass);


--
-- Name: gw_model_grants id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_model_grants ALTER COLUMN id SET DEFAULT nextval('public.gw_model_grants_id_seq'::regclass);


--
-- Name: gw_models id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_models ALTER COLUMN id SET DEFAULT nextval('public.gw_models_id_seq'::regclass);


--
-- Name: gw_test_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_test_records ALTER COLUMN id SET DEFAULT nextval('public.gw_test_records_id_seq'::regclass);


--
-- Name: mcp_credentials id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_credentials ALTER COLUMN id SET DEFAULT nextval('public.mcp_credentials_id_seq'::regclass);


--
-- Name: mcp_gateway_role_grants id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_gateway_role_grants ALTER COLUMN id SET DEFAULT nextval('public.mcp_gateway_role_grants_id_seq'::regclass);


--
-- Name: mcp_gateway_tools id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_gateway_tools ALTER COLUMN id SET DEFAULT nextval('public.mcp_gateway_tools_id_seq'::regclass);


--
-- Name: mcp_usage_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_usage_logs ALTER COLUMN id SET DEFAULT nextval('public.mcp_usage_logs_id_seq'::regclass);


--
-- Name: netdisk_file id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.netdisk_file ALTER COLUMN id SET DEFAULT nextval('public.netdisk_file_id_seq'::regclass);


--
-- Name: netdisk_file_permission id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.netdisk_file_permission ALTER COLUMN id SET DEFAULT nextval('public.netdisk_file_permission_id_seq'::regclass);


--
-- Name: netdisk_file_review id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.netdisk_file_review ALTER COLUMN id SET DEFAULT nextval('public.netdisk_file_review_id_seq'::regclass);


--
-- Name: pharmacy_drug_fields id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_drug_fields ALTER COLUMN id SET DEFAULT nextval('public.pharmacy_drug_fields_id_seq'::regclass);


--
-- Name: pharmacy_materials id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_materials ALTER COLUMN id SET DEFAULT nextval('public.pharmacy_materials_id_seq'::regclass);


--
-- Name: pharmacy_prescriptions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_prescriptions ALTER COLUMN id SET DEFAULT nextval('public.pharmacy_prescriptions_id_seq'::regclass);


--
-- Name: pharmacy_review_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_review_logs ALTER COLUMN id SET DEFAULT nextval('public.pharmacy_review_logs_id_seq'::regclass);


--
-- Name: sys_audit_dept_scope id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_audit_dept_scope ALTER COLUMN id SET DEFAULT nextval('public.sys_audit_dept_scope_id_seq'::regclass);


--
-- Name: sys_captcha_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_captcha_log ALTER COLUMN id SET DEFAULT nextval('public.sys_captcha_log_id_seq'::regclass);


--
-- Name: sys_config id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_config ALTER COLUMN id SET DEFAULT nextval('public.sys_config_id_seq'::regclass);


--
-- Name: sys_datasource id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_datasource ALTER COLUMN id SET DEFAULT nextval('public.sys_datasource_id_seq'::regclass);


--
-- Name: sys_dept id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_dept ALTER COLUMN id SET DEFAULT nextval('public.sys_dept_id_seq'::regclass);


--
-- Name: sys_dict_item id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_dict_item ALTER COLUMN id SET DEFAULT nextval('public.sys_dict_item_id_seq'::regclass);


--
-- Name: sys_dict_type id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_dict_type ALTER COLUMN id SET DEFAULT nextval('public.sys_dict_type_id_seq'::regclass);


--
-- Name: sys_ds_capability_config id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_ds_capability_config ALTER COLUMN id SET DEFAULT nextval('public.sys_ds_capability_config_id_seq'::regclass);


--
-- Name: sys_ds_role_capability id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_ds_role_capability ALTER COLUMN id SET DEFAULT nextval('public.sys_ds_role_capability_id_seq'::regclass);


--
-- Name: sys_enterprise_config_scheme id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_enterprise_config_scheme ALTER COLUMN id SET DEFAULT nextval('public.sys_enterprise_config_scheme_id_seq'::regclass);


--
-- Name: sys_login_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_login_log ALTER COLUMN id SET DEFAULT nextval('public.sys_login_log_id_seq'::regclass);


--
-- Name: sys_menu id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_menu ALTER COLUMN id SET DEFAULT nextval('public.sys_menu_id_seq'::regclass);


--
-- Name: sys_operation_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_operation_log ALTER COLUMN id SET DEFAULT nextval('public.sys_operation_log_id_seq'::regclass);


--
-- Name: sys_role id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_role ALTER COLUMN id SET DEFAULT nextval('public.sys_role_id_seq'::regclass);


--
-- Name: sys_task id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_task ALTER COLUMN id SET DEFAULT nextval('public.sys_task_id_seq'::regclass);


--
-- Name: sys_task_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_task_log ALTER COLUMN id SET DEFAULT nextval('public.sys_task_log_id_seq'::regclass);


--
-- Name: sys_user id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_user ALTER COLUMN id SET DEFAULT nextval('public.sys_user_id_seq'::regclass);


--
-- Name: teaching_operation_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teaching_operation_logs ALTER COLUMN id SET DEFAULT nextval('public.teaching_operation_logs_id_seq'::regclass);


--
-- Name: teaching_rules id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teaching_rules ALTER COLUMN id SET DEFAULT nextval('public.teaching_rules_id_seq'::regclass);


--
-- Name: teaching_tasks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teaching_tasks ALTER COLUMN id SET DEFAULT nextval('public.teaching_tasks_id_seq'::regclass);


--
-- Name: todo id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.todo ALTER COLUMN id SET DEFAULT nextval('public.todo_id_seq'::regclass);


--
-- Name: tool_storage id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tool_storage ALTER COLUMN id SET DEFAULT nextval('public.tool_storage_id_seq'::regclass);


--
-- Name: pi_workflows PK_3a9df73dce907bca2332e34614f; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_workflows
    ADD CONSTRAINT "PK_3a9df73dce907bca2332e34614f" PRIMARY KEY (id);


--
-- Name: pi_runs PK_565eb38f8007dc886d0f8c79756; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_runs
    ADD CONSTRAINT "PK_565eb38f8007dc886d0f8c79756" PRIMARY KEY (id);


--
-- Name: pi_run_events PK_82fc2de15597268e8cc7fd9bdec; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_run_events
    ADD CONSTRAINT "PK_82fc2de15597268e8cc7fd9bdec" PRIMARY KEY (id);


--
-- Name: pi_skills PK_8f87ede3a3722f4b6a71881c6b4; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_skills
    ADD CONSTRAINT "PK_8f87ede3a3722f4b6a71881c6b4" PRIMARY KEY (id);


--
-- Name: pi_resources PK_cc32107f9a257f2a4e04975d4b8; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_resources
    ADD CONSTRAINT "PK_cc32107f9a257f2a4e04975d4b8" PRIMARY KEY (id);


--
-- Name: pi_secrets PK_db3259bd7772a1b7deb794e52bb; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_secrets
    ADD CONSTRAINT "PK_db3259bd7772a1b7deb794e52bb" PRIMARY KEY (id);


--
-- Name: pi_mcp_servers PK_e7134955bc2187dc49abca973ab; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_mcp_servers
    ADD CONSTRAINT "PK_e7134955bc2187dc49abca973ab" PRIMARY KEY (id);


--
-- Name: pi_ext_systems PK_f80b8b3af3d0004cf1dd6f6625a; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_ext_systems
    ADD CONSTRAINT "PK_f80b8b3af3d0004cf1dd6f6625a" PRIMARY KEY (id);


--
-- Name: pi_artifacts pi_artifacts_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_artifacts
    ADD CONSTRAINT pi_artifacts_pkey PRIMARY KEY (id);


--
-- Name: pi_artifacts pi_artifacts_run_id_path_key; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_artifacts
    ADD CONSTRAINT pi_artifacts_run_id_path_key UNIQUE (run_id, path);


--
-- Name: pi_tool_executions pi_tool_executions_pkey; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_tool_executions
    ADD CONSTRAINT pi_tool_executions_pkey PRIMARY KEY (id);


--
-- Name: pi_tool_executions uq_pi_tool_call; Type: CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_tool_executions
    ADD CONSTRAINT uq_pi_tool_call UNIQUE (run_id, logical_call_id);


--
-- Name: netdisk_file_permission PK_0362e49a94878c3a1b927e8d610; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.netdisk_file_permission
    ADD CONSTRAINT "PK_0362e49a94878c3a1b927e8d610" PRIMARY KEY (id);


--
-- Name: business_reference_data_change_log PK_1199e25083685ca1df4e207bf48; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_reference_data_change_log
    ADD CONSTRAINT "PK_1199e25083685ca1df4e207bf48" PRIMARY KEY (id);


--
-- Name: sys_role PK_12875ba0686cf845f353704dc7b; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_role
    ADD CONSTRAINT "PK_12875ba0686cf845f353704dc7b" PRIMARY KEY (id);


--
-- Name: netdisk_file PK_18c9a763669d553a906cf166ada; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.netdisk_file
    ADD CONSTRAINT "PK_18c9a763669d553a906cf166ada" PRIMARY KEY (id);


--
-- Name: sys_audit_dept_scope PK_1c5581f38909cd7d5f17920cbc1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_audit_dept_scope
    ADD CONSTRAINT "PK_1c5581f38909cd7d5f17920cbc1" PRIMARY KEY (id);


--
-- Name: gw_accounts PK_223a18983ee578a119ade8ed0ba; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_accounts
    ADD CONSTRAINT "PK_223a18983ee578a119ade8ed0ba" PRIMARY KEY (id);


--
-- Name: sys_operation_log PK_343bc6ad1d4afdc799aa56f1a3c; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_operation_log
    ADD CONSTRAINT "PK_343bc6ad1d4afdc799aa56f1a3c" PRIMARY KEY (id);


--
-- Name: tool_storage PK_359622b58f376fc270d8d379ba9; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tool_storage
    ADD CONSTRAINT "PK_359622b58f376fc270d8d379ba9" PRIMARY KEY (id);


--
-- Name: doc_tasks PK_3673566765637c06a98a54fdfa6; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_tasks
    ADD CONSTRAINT "PK_3673566765637c06a98a54fdfa6" PRIMARY KEY (id);


--
-- Name: sys_datasource PK_39c0bb4829e6a4b43dc061c6096; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_datasource
    ADD CONSTRAINT "PK_39c0bb4829e6a4b43dc061c6096" PRIMARY KEY (id);


--
-- Name: sys_task PK_3d937a6cf6a18816271f8bea8bf; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_task
    ADD CONSTRAINT "PK_3d937a6cf6a18816271f8bea8bf" PRIMARY KEY (id);


--
-- Name: teaching_tasks PK_46852a941160d550dba2539a84f; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teaching_tasks
    ADD CONSTRAINT "PK_46852a941160d550dba2539a84f" PRIMARY KEY (id);


--
-- Name: gw_keys PK_476a0b63cc9aced37e6576d1386; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_keys
    ADD CONSTRAINT "PK_476a0b63cc9aced37e6576d1386" PRIMARY KEY (id);


--
-- Name: sys_login_log PK_58546a7f24713923b02c0a7e252; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_login_log
    ADD CONSTRAINT "PK_58546a7f24713923b02c0a7e252" PRIMARY KEY (id);


--
-- Name: sys_ds_role_capability PK_67d75219b0a3ae6e8fa18351349; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_ds_role_capability
    ADD CONSTRAINT "PK_67d75219b0a3ae6e8fa18351349" PRIMARY KEY (id);


--
-- Name: doc_templates PK_690cd4c3e2466f36605f2f7f833; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_templates
    ADD CONSTRAINT "PK_690cd4c3e2466f36605f2f7f833" PRIMARY KEY (id);


--
-- Name: netdisk_file_review PK_7ec58ddbe7c342cedbee801b79d; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.netdisk_file_review
    ADD CONSTRAINT "PK_7ec58ddbe7c342cedbee801b79d" PRIMARY KEY (id);


--
-- Name: sys_config PK_8791cee36df4c4d04a9acffed27; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_config
    ADD CONSTRAINT "PK_8791cee36df4c4d04a9acffed27" PRIMARY KEY (id);


--
-- Name: sys_dict_item PK_88f1e2a3113ea467e938dfb8af3; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_dict_item
    ADD CONSTRAINT "PK_88f1e2a3113ea467e938dfb8af3" PRIMARY KEY (id);


--
-- Name: sys_menu PK_8b22e66a03950819c40639e58f8; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_menu
    ADD CONSTRAINT "PK_8b22e66a03950819c40639e58f8" PRIMARY KEY (id);


--
-- Name: mcp_credentials PK_8e8e0e38a1df263efa1b22a81a5; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_credentials
    ADD CONSTRAINT "PK_8e8e0e38a1df263efa1b22a81a5" PRIMARY KEY (id);


--
-- Name: doc_categories PK_97c69c6eedd24523a935599deba; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_categories
    ADD CONSTRAINT "PK_97c69c6eedd24523a935599deba" PRIMARY KEY (id);


--
-- Name: sys_task_log PK_9baa420f823a571788fc60da9e4; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_task_log
    ADD CONSTRAINT "PK_9baa420f823a571788fc60da9e4" PRIMARY KEY (id);


--
-- Name: gw_audit_logs PK_9e5ec25738d69e788b9764c64cb; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_audit_logs
    ADD CONSTRAINT "PK_9e5ec25738d69e788b9764c64cb" PRIMARY KEY (id);


--
-- Name: sys_role_menus PK_9eac9bab0f67d718d7e23685c81; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_role_menus
    ADD CONSTRAINT "PK_9eac9bab0f67d718d7e23685c81" PRIMARY KEY (role_id, menu_id);


--
-- Name: sys_user_roles PK_a86802699e6dfa8e45f2219cb39; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_user_roles
    ADD CONSTRAINT "PK_a86802699e6dfa8e45f2219cb39" PRIMARY KEY (user_id, role_id);


--
-- Name: business_reference_data_tag PK_b237f5bfe0641c53f45e9e34037; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_reference_data_tag
    ADD CONSTRAINT "PK_b237f5bfe0641c53f45e9e34037" PRIMARY KEY (id);


--
-- Name: sys_user PK_b286272b5d723fa76dca97a159e; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_user
    ADD CONSTRAINT "PK_b286272b5d723fa76dca97a159e" PRIMARY KEY (id);


--
-- Name: gw_models PK_b40ead2b6ef2dbdc89eed5040de; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_models
    ADD CONSTRAINT "PK_b40ead2b6ef2dbdc89eed5040de" PRIMARY KEY (id);


--
-- Name: sys_dept PK_bcff95950c9e1012cf91f2d3134; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_dept
    ADD CONSTRAINT "PK_bcff95950c9e1012cf91f2d3134" PRIMARY KEY (id);


--
-- Name: user_refresh_tokens PK_c5f5cf35bd8aabd1ebe9bb13409; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_refresh_tokens
    ADD CONSTRAINT "PK_c5f5cf35bd8aabd1ebe9bb13409" PRIMARY KEY (id);


--
-- Name: pharmacy_drugs PK_cc856a561e873cc8177adf1fb56; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_drugs
    ADD CONSTRAINT "PK_cc856a561e873cc8177adf1fb56" PRIMARY KEY (id, tenant_id);


--
-- Name: gw_test_records PK_cfbb3473813d81f81514a181035; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_test_records
    ADD CONSTRAINT "PK_cfbb3473813d81f81514a181035" PRIMARY KEY (id);


--
-- Name: sys_dict_type PK_d19dd3a7b82c198dc6fe86bfaf1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_dict_type
    ADD CONSTRAINT "PK_d19dd3a7b82c198dc6fe86bfaf1" PRIMARY KEY (id);


--
-- Name: todo PK_d429b7114371f6a35c5cb4776a7; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.todo
    ADD CONSTRAINT "PK_d429b7114371f6a35c5cb4776a7" PRIMARY KEY (id);


--
-- Name: business_reference_data_source PK_d704d3d2bc0789722b9e5d943c5; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_reference_data_source
    ADD CONSTRAINT "PK_d704d3d2bc0789722b9e5d943c5" PRIMARY KEY (id);


--
-- Name: gw_model_grants PK_dffd5eda44baa73b1137c43221e; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gw_model_grants
    ADD CONSTRAINT "PK_dffd5eda44baa73b1137c43221e" PRIMARY KEY (id);


--
-- Name: teaching_rules PK_e010b48760a4cfec2059a541d57; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teaching_rules
    ADD CONSTRAINT "PK_e010b48760a4cfec2059a541d57" PRIMARY KEY (id);


--
-- Name: pharmacy_prescriptions PK_e2abb926dcdede9b912ba0eaa25; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_prescriptions
    ADD CONSTRAINT "PK_e2abb926dcdede9b912ba0eaa25" PRIMARY KEY (id);


--
-- Name: pharmacy_materials PK_e72c229df159917470578a2462f; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_materials
    ADD CONSTRAINT "PK_e72c229df159917470578a2462f" PRIMARY KEY (id);


--
-- Name: sys_ds_capability_config PK_e896ef93912f762e6ba3fdef1e1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_ds_capability_config
    ADD CONSTRAINT "PK_e896ef93912f762e6ba3fdef1e1" PRIMARY KEY (id);


--
-- Name: user_access_tokens PK_f07c49baf74e5d699c83e2ec2bd; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_access_tokens
    ADD CONSTRAINT "PK_f07c49baf74e5d699c83e2ec2bd" PRIMARY KEY (id);


--
-- Name: teaching_operation_logs PK_f9b4ebb103e63cab142d981a38c; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.teaching_operation_logs
    ADD CONSTRAINT "PK_f9b4ebb103e63cab142d981a38c" PRIMARY KEY (id);


--
-- Name: sys_captcha_log PK_f9bbb657efa0008a34349f0b685; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_captcha_log
    ADD CONSTRAINT "PK_f9bbb657efa0008a34349f0b685" PRIMARY KEY (id);


--
-- Name: mcp_usage_logs PK_mcp_usage_logs_id; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_usage_logs
    ADD CONSTRAINT "PK_mcp_usage_logs_id" PRIMARY KEY (id);


--
-- Name: user_refresh_tokens REL_1dfd080c2abf42198691b60ae3; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_refresh_tokens
    ADD CONSTRAINT "REL_1dfd080c2abf42198691b60ae3" UNIQUE ("accessTokenId");


--
-- Name: sys_role UQ_05edc0a51f41bb16b7d8137da94; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_role
    ADD CONSTRAINT "UQ_05edc0a51f41bb16b7d8137da94" UNIQUE (value);


--
-- Name: sys_role UQ_223de54d6badbe43a5490450c30; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_role
    ADD CONSTRAINT "UQ_223de54d6badbe43a5490450c30" UNIQUE (name);


--
-- Name: sys_config UQ_2c363c25cf99bcaab3a7f389ba6; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_config
    ADD CONSTRAINT "UQ_2c363c25cf99bcaab3a7f389ba6" UNIQUE (key);


--
-- Name: netdisk_file UQ_45ef84fcb4e85fefd6bbf8ed313; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.netdisk_file
    ADD CONSTRAINT "UQ_45ef84fcb4e85fefd6bbf8ed313" UNIQUE (path);


--
-- Name: netdisk_file_permission UQ_5ea36481aecffe48eb3270ad7e0; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.netdisk_file_permission
    ADD CONSTRAINT "UQ_5ea36481aecffe48eb3270ad7e0" UNIQUE (path, type, role_id);


--
-- Name: sys_dict_type UQ_74d0045ff7fab9f67adc0b1bda9; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_dict_type
    ADD CONSTRAINT "UQ_74d0045ff7fab9f67adc0b1bda9" UNIQUE (code);


--
-- Name: sys_user UQ_9e7164b2f1ea1348bc0eb0a7da4; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_user
    ADD CONSTRAINT "UQ_9e7164b2f1ea1348bc0eb0a7da4" UNIQUE (username);


--
-- Name: sys_task UQ_ef8e5ab5ef2fe0ddb1428439ef4; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_task
    ADD CONSTRAINT "UQ_ef8e5ab5ef2fe0ddb1428439ef4" UNIQUE (name);


--
-- Name: business_reference_data_column business_reference_data_column_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_reference_data_column
    ADD CONSTRAINT business_reference_data_column_pkey PRIMARY KEY (id);


--
-- Name: business_reference_data_row_history business_reference_data_row_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_reference_data_row_history
    ADD CONSTRAINT business_reference_data_row_history_pkey PRIMARY KEY (id);


--
-- Name: business_reference_data_row business_reference_data_row_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_reference_data_row
    ADD CONSTRAINT business_reference_data_row_pkey PRIMARY KEY (id);


--
-- Name: doc_executions doc_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_executions
    ADD CONSTRAINT doc_executions_pkey PRIMARY KEY (id);


--
-- Name: doc_template_compile_executions doc_template_compile_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_template_compile_executions
    ADD CONSTRAINT doc_template_compile_executions_pkey PRIMARY KEY (id);


--
-- Name: doc_template_versions doc_template_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_template_versions
    ADD CONSTRAINT doc_template_versions_pkey PRIMARY KEY (id);


--
-- Name: ds_change_log ds_change_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_change_log
    ADD CONSTRAINT ds_change_log_pkey PRIMARY KEY (id);


--
-- Name: ds_column ds_column_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_column
    ADD CONSTRAINT ds_column_pkey PRIMARY KEY (id);


--
-- Name: ds_reference ds_reference_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_reference
    ADD CONSTRAINT ds_reference_pkey PRIMARY KEY (id);


--
-- Name: ds_row ds_row_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_row
    ADD CONSTRAINT ds_row_pkey PRIMARY KEY (id);


--
-- Name: ds_source ds_source_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_source
    ADD CONSTRAINT ds_source_pkey PRIMARY KEY (id);


--
-- Name: ds_source_version ds_source_version_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_source_version
    ADD CONSTRAINT ds_source_version_pkey PRIMARY KEY (id);


--
-- Name: ds_tag ds_tag_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_tag
    ADD CONSTRAINT ds_tag_pkey PRIMARY KEY (id);


--
-- Name: ds_version_column ds_version_column_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ds_version_column
    ADD CONSTRAINT ds_version_column_pkey PRIMARY KEY (version_id, column_id);


--
-- Name: file_config file_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.file_config
    ADD CONSTRAINT file_config_pkey PRIMARY KEY (id);


--
-- Name: mcp_gateway_role_grants mcp_gateway_role_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_gateway_role_grants
    ADD CONSTRAINT mcp_gateway_role_grants_pkey PRIMARY KEY (id);


--
-- Name: mcp_gateway_tools mcp_gateway_tools_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mcp_gateway_tools
    ADD CONSTRAINT mcp_gateway_tools_pkey PRIMARY KEY (id);


--
-- Name: pharmacy_drug_fields pharmacy_drug_fields_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_drug_fields
    ADD CONSTRAINT pharmacy_drug_fields_pkey PRIMARY KEY (id);


--
-- Name: pharmacy_review_logs pharmacy_review_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_review_logs
    ADD CONSTRAINT pharmacy_review_logs_pkey PRIMARY KEY (id);


--
-- Name: sys_enterprise_config_scheme sys_enterprise_config_scheme_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_enterprise_config_scheme
    ADD CONSTRAINT sys_enterprise_config_scheme_pkey PRIMARY KEY (id);


--
-- Name: sys_audit_dept_scope uk_auditor_dept; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_audit_dept_scope
    ADD CONSTRAINT uk_auditor_dept UNIQUE (auditor_id, dept_id);


--
-- Name: pharmacy_drug_fields uq_pharmacy_drug_field; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pharmacy_drug_fields
    ADD CONSTRAINT uq_pharmacy_drug_field UNIQUE (tenant_id, drug_id, field_code);


--
-- Name: idx_pi_run_event_cursor; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX idx_pi_run_event_cursor ON platform.pi_run_events USING btree (run_id, id);


--
-- Name: idx_pi_run_owner; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX idx_pi_run_owner ON platform.pi_runs USING btree (user_id, created_at);


--
-- Name: idx_pi_tool_pending; Type: INDEX; Schema: platform; Owner: -
--

CREATE INDEX idx_pi_tool_pending ON platform.pi_tool_executions USING btree (run_id, status) WHERE ((status)::text = ANY ((ARRAY['running'::character varying, 'unknown'::character varying])::text[]));


--
-- Name: uq_pi_ext_code; Type: INDEX; Schema: platform; Owner: -
--

CREATE UNIQUE INDEX uq_pi_ext_code ON platform.pi_ext_systems USING btree (tenant_id, code);


--
-- Name: uq_pi_mcp_code; Type: INDEX; Schema: platform; Owner: -
--

CREATE UNIQUE INDEX uq_pi_mcp_code ON platform.pi_mcp_servers USING btree (tenant_id, code);


--
-- Name: uq_pi_run_event_key; Type: INDEX; Schema: platform; Owner: -
--

CREATE UNIQUE INDEX uq_pi_run_event_key ON platform.pi_run_events USING btree (run_id, event_key);


--
-- Name: uq_pi_run_idempotency; Type: INDEX; Schema: platform; Owner: -
--

CREATE UNIQUE INDEX uq_pi_run_idempotency ON platform.pi_runs USING btree (tenant_id, user_id, idempotency_key);


--
-- Name: uq_pi_secret_code; Type: INDEX; Schema: platform; Owner: -
--

CREATE UNIQUE INDEX uq_pi_secret_code ON platform.pi_secrets USING btree (tenant_id, code);


--
-- Name: uq_pi_skill_code; Type: INDEX; Schema: platform; Owner: -
--

CREATE UNIQUE INDEX uq_pi_skill_code ON platform.pi_skills USING btree (tenant_id, code);


--
-- Name: uq_pi_workflow_version; Type: INDEX; Schema: platform; Owner: -
--

CREATE UNIQUE INDEX uq_pi_workflow_version ON platform.pi_workflows USING btree (tenant_id, name, version);


--
-- Name: IDX_13f14a7f6c6e4bb103889e266e; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IDX_13f14a7f6c6e4bb103889e266e" ON public.gw_models USING btree (display_name);


--
-- Name: IDX_2b95fdc95b329d66c18f5baed6; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_2b95fdc95b329d66c18f5baed6" ON public.sys_role_menus USING btree (menu_id);


--
-- Name: IDX_35ce749b04d57e226d059e0f63; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_35ce749b04d57e226d059e0f63" ON public.sys_role_menus USING btree (role_id);


--
-- Name: IDX_4e2522907fd6533f8c984aa164; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IDX_4e2522907fd6533f8c984aa164" ON public.gw_keys USING btree (newapi_token_id);


--
-- Name: IDX_6d61c5b3f76a3419d93a421669; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_6d61c5b3f76a3419d93a421669" ON public.sys_user_roles USING btree (role_id);


--
-- Name: IDX_86dd79497976ce283fe8024b51; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IDX_86dd79497976ce283fe8024b51" ON public.gw_accounts USING btree ("userId");


--
-- Name: IDX_96311d970191a044ec048011f4; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "IDX_96311d970191a044ec048011f4" ON public.sys_user_roles USING btree (user_id);


--
-- Name: IDX_ca8de637973fb75adfd0699791; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "IDX_ca8de637973fb75adfd0699791" ON public.gw_accounts USING btree (newapi_user_id);


--
-- Name: idx_audit_dept_scope_auditor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_dept_scope_auditor ON public.sys_audit_dept_scope USING btree (auditor_id);


--
-- Name: idx_business_reference_data_change_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_business_reference_data_change_source ON public.business_reference_data_change_log USING btree (source_id, created_at);


--
-- Name: idx_business_reference_data_history_batch_ord; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_business_reference_data_history_batch_ord ON public.business_reference_data_row_history USING btree (source_id, batch_id, ord);


--
-- Name: idx_business_reference_data_history_source_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_business_reference_data_history_source_time ON public.business_reference_data_row_history USING btree (source_id, archived_at DESC, id DESC);


--
-- Name: idx_business_reference_data_row_source_live; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_business_reference_data_row_source_live ON public.business_reference_data_row USING btree (source_id) WHERE (deleted = false);


--
-- Name: idx_business_reference_data_row_source_ord; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_business_reference_data_row_source_ord ON public.business_reference_data_row USING btree (source_id, ord);


--
-- Name: idx_doc_task_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_doc_task_owner ON public.doc_tasks USING btree (created_by, created_at);


--
-- Name: idx_doc_template_compile_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_doc_template_compile_owner ON public.doc_template_compile_executions USING btree (created_by, created_at);


--
-- Name: idx_doc_template_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_doc_template_owner ON public.doc_templates USING btree (created_by);


--
-- Name: idx_ds_change_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ds_change_source ON public.ds_change_log USING btree (source_id, created_at);


--
-- Name: idx_ds_row_source_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ds_row_source_key ON public.ds_row USING btree (source_id, business_key_norm);


--
-- Name: idx_ds_row_version_ord; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ds_row_version_ord ON public.ds_row USING btree (version_id, ord);


--
-- Name: idx_gw_accounts_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gw_accounts_status ON public.gw_accounts USING btree (init_status);


--
-- Name: idx_gw_audit_category_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gw_audit_category_action ON public.gw_audit_logs USING btree (category, action);


--
-- Name: idx_gw_audit_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gw_audit_created_at ON public.gw_audit_logs USING btree (created_at);


--
-- Name: idx_gw_audit_operator_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gw_audit_operator_time ON public.gw_audit_logs USING btree (operator_id, created_at);


--
-- Name: idx_gw_audit_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gw_audit_target ON public.gw_audit_logs USING btree (target_type, target_id);


--
-- Name: idx_gw_audit_target_user_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gw_audit_target_user_time ON public.gw_audit_logs USING btree (target_user_id, created_at);


--
-- Name: idx_gw_models_channel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gw_models_channel ON public.gw_models USING btree (channel_ids);


--
-- Name: idx_gw_test_channel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gw_test_channel ON public.gw_test_records USING btree (channel_id, tested_at);


--
-- Name: idx_mcp_gateway_role_grant_tool; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_mcp_gateway_role_grant_tool ON public.mcp_gateway_role_grants USING btree (tool_id);


--
-- Name: idx_mcp_usage_logs_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_mcp_usage_logs_user_id ON public.mcp_usage_logs USING btree (user_id);


--
-- Name: idx_netdisk_file_uploader; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_netdisk_file_uploader ON public.netdisk_file USING btree (uploader_id);


--
-- Name: idx_netdisk_perm_path; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_netdisk_perm_path ON public.netdisk_file_permission USING btree (path);


--
-- Name: idx_netdisk_review_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_netdisk_review_status ON public.netdisk_file_review USING btree (status);


--
-- Name: idx_op_log_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_op_log_created_at ON public.sys_operation_log USING btree (created_at);


--
-- Name: idx_op_log_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_op_log_event_id ON public.sys_operation_log USING btree (event_id);


--
-- Name: idx_op_log_module_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_op_log_module_action ON public.sys_operation_log USING btree (module, action);


--
-- Name: idx_op_log_operator; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_op_log_operator ON public.sys_operation_log USING btree (operator_id, created_at);


--
-- Name: idx_op_log_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_op_log_source ON public.sys_operation_log USING btree (source);


--
-- Name: idx_op_log_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_op_log_target ON public.sys_operation_log USING btree (target_type, target_id);


--
-- Name: idx_op_log_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_op_log_task ON public.sys_operation_log USING btree (task_id);


--
-- Name: idx_pharmacy_drug_field_list; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pharmacy_drug_field_list ON public.pharmacy_drug_fields USING btree (tenant_id, drug_id);


--
-- Name: idx_pharmacy_drugs_status_node; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pharmacy_drugs_status_node ON public.pharmacy_drugs USING btree (tenant_id, status, node);


--
-- Name: idx_pharmacy_material_list; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pharmacy_material_list ON public.pharmacy_materials USING btree (tenant_id, drug_id, deleted_at);


--
-- Name: idx_pharmacy_review_logs_drug; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pharmacy_review_logs_drug ON public.pharmacy_review_logs USING btree (tenant_id, drug_id);


--
-- Name: idx_sys_ds_role_capability_cap; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sys_ds_role_capability_cap ON public.sys_ds_role_capability USING btree (capability_code);


--
-- Name: idx_sys_ds_role_capability_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sys_ds_role_capability_role ON public.sys_ds_role_capability USING btree (role_id);


--
-- Name: idx_teaching_oplog_creator; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_teaching_oplog_creator ON public.teaching_operation_logs USING btree (created_by, created_at);


--
-- Name: idx_teaching_rule_creator; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_teaching_rule_creator ON public.teaching_rules USING btree (created_by, created_at);


--
-- Name: idx_teaching_task_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_teaching_task_owner ON public.teaching_tasks USING btree (created_by, created_at);


--
-- Name: uk_business_reference_data_column_label; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_business_reference_data_column_label ON public.business_reference_data_column USING btree (source_id, label_key) WHERE (deleted = false);


--
-- Name: uk_business_reference_data_column_ord; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_business_reference_data_column_ord ON public.business_reference_data_column USING btree (source_id, ord);


--
-- Name: uk_business_reference_data_source_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_business_reference_data_source_name ON public.business_reference_data_source USING btree (name) WHERE (deleted = false);


--
-- Name: uk_business_reference_data_tag; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_business_reference_data_tag ON public.business_reference_data_tag USING btree (tag);


--
-- Name: uk_ds_column_label; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_ds_column_label ON public.ds_column USING btree (source_id, label_key) WHERE (deleted = false);


--
-- Name: uk_ds_reference; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_ds_reference ON public.ds_reference USING btree (source_id, ref_type, ref_id, business_key);


--
-- Name: uk_ds_source_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_ds_source_name ON public.ds_source USING btree (name) WHERE (deleted = false);


--
-- Name: uk_ds_tag; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_ds_tag ON public.ds_tag USING btree (tag);


--
-- Name: uk_ds_version_no; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uk_ds_version_no ON public.ds_source_version USING btree (source_id, version_no);


--
-- Name: uq_doc_execution_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_doc_execution_request ON public.doc_executions USING btree (created_by, request_key);


--
-- Name: uq_doc_execution_run; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_doc_execution_run ON public.doc_executions USING btree (run_id);


--
-- Name: uq_doc_template_compile_run; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_doc_template_compile_run ON public.doc_template_compile_executions USING btree (run_id);


--
-- Name: uq_doc_template_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_doc_template_version ON public.doc_template_versions USING btree (template_id, version);


--
-- Name: uq_gw_grants_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_gw_grants_active ON public.gw_model_grants USING btree (subject_type, subject_id, model_id) WHERE ((status)::text = 'active'::text);


--
-- Name: uq_gw_keys_user_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_gw_keys_user_name ON public.gw_keys USING btree (user_id, name) WHERE ((status)::text <> 'revoked'::text);


--
-- Name: uq_mcp_credentials_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_mcp_credentials_user_id ON public.mcp_credentials USING btree (user_id);


--
-- Name: uq_mcp_gateway_role_grant; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_mcp_gateway_role_grant ON public.mcp_gateway_role_grants USING btree (role_id, tool_id);


--
-- Name: uq_mcp_gateway_tool_public; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_mcp_gateway_tool_public ON public.mcp_gateway_tools USING btree (public_name);


--
-- Name: uq_mcp_gateway_tool_remote; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_mcp_gateway_tool_remote ON public.mcp_gateway_tools USING btree (system_id, remote_name);


--
-- Name: uq_pharmacy_material_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_pharmacy_material_active ON public.pharmacy_materials USING btree (tenant_id, drug_id, name, size_bytes) WHERE (deleted_at IS NULL);


--
-- Name: uq_sys_datasource_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_sys_datasource_code ON public.sys_datasource USING btree (code);


--
-- Name: uq_sys_ds_capability_config_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_sys_ds_capability_config_code ON public.sys_ds_capability_config USING btree (capability_code);


--
-- Name: uq_sys_ds_role_capability_cap; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_sys_ds_role_capability_cap ON public.sys_ds_role_capability USING btree (role_id, capability_code);


--
-- Name: ux_file_config_singleton; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_file_config_singleton ON public.file_config USING btree (singleton);


--
-- Name: pi_artifacts pi_artifacts_run_id_fkey; Type: FK CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_artifacts
    ADD CONSTRAINT pi_artifacts_run_id_fkey FOREIGN KEY (run_id) REFERENCES platform.pi_runs(id) ON DELETE CASCADE;


--
-- Name: pi_tool_executions pi_tool_executions_run_id_fkey; Type: FK CONSTRAINT; Schema: platform; Owner: -
--

ALTER TABLE ONLY platform.pi_tool_executions
    ADD CONSTRAINT pi_tool_executions_run_id_fkey FOREIGN KEY (run_id) REFERENCES platform.pi_runs(id) ON DELETE CASCADE;


--
-- Name: user_refresh_tokens FK_1dfd080c2abf42198691b60ae39; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_refresh_tokens
    ADD CONSTRAINT "FK_1dfd080c2abf42198691b60ae39" FOREIGN KEY ("accessTokenId") REFERENCES public.user_access_tokens(id) ON DELETE CASCADE;


--
-- Name: sys_role_menus FK_2b95fdc95b329d66c18f5baed6d; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_role_menus
    ADD CONSTRAINT "FK_2b95fdc95b329d66c18f5baed6d" FOREIGN KEY (menu_id) REFERENCES public.sys_menu(id) ON DELETE CASCADE;


--
-- Name: sys_login_log FK_3029712e0df6a28edaee46fd470; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_login_log
    ADD CONSTRAINT "FK_3029712e0df6a28edaee46fd470" FOREIGN KEY (user_id) REFERENCES public.sys_user(id) ON DELETE CASCADE;


--
-- Name: sys_role_menus FK_35ce749b04d57e226d059e0f633; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_role_menus
    ADD CONSTRAINT "FK_35ce749b04d57e226d059e0f633" FOREIGN KEY (role_id) REFERENCES public.sys_role(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: sys_audit_dept_scope FK_3ff266bed651229c83d8f2f42c9; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_audit_dept_scope
    ADD CONSTRAINT "FK_3ff266bed651229c83d8f2f42c9" FOREIGN KEY (dept_id) REFERENCES public.sys_dept(id) ON DELETE CASCADE;


--
-- Name: sys_user_roles FK_6d61c5b3f76a3419d93a4216695; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_user_roles
    ADD CONSTRAINT "FK_6d61c5b3f76a3419d93a4216695" FOREIGN KEY (role_id) REFERENCES public.sys_role(id);


--
-- Name: sys_audit_dept_scope FK_76c6e69cfcde1de1cc9aaf46bec; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_audit_dept_scope
    ADD CONSTRAINT "FK_76c6e69cfcde1de1cc9aaf46bec" FOREIGN KEY (auditor_id) REFERENCES public.sys_user(id) ON DELETE CASCADE;


--
-- Name: sys_user_roles FK_96311d970191a044ec048011f44; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_user_roles
    ADD CONSTRAINT "FK_96311d970191a044ec048011f44" FOREIGN KEY (user_id) REFERENCES public.sys_user(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: sys_user FK_96bde34263e2ae3b46f011124ac; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_user
    ADD CONSTRAINT "FK_96bde34263e2ae3b46f011124ac" FOREIGN KEY (dept_id) REFERENCES public.sys_dept(id);


--
-- Name: todo FK_9cb7989853c4cb7fe427db4b260; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.todo
    ADD CONSTRAINT "FK_9cb7989853c4cb7fe427db4b260" FOREIGN KEY (user_id) REFERENCES public.sys_user(id);


--
-- Name: sys_dept FK_c75280b01c49779f2323536db67; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_dept
    ADD CONSTRAINT "FK_c75280b01c49779f2323536db67" FOREIGN KEY ("parentId") REFERENCES public.sys_dept(id) ON DELETE SET NULL;


--
-- Name: user_access_tokens FK_e9d9d0c303432e4e5e48c1c3e90; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_access_tokens
    ADD CONSTRAINT "FK_e9d9d0c303432e4e5e48c1c3e90" FOREIGN KEY (user_id) REFERENCES public.sys_user(id) ON DELETE CASCADE;


--
-- Name: sys_task_log FK_f4d9c36052fdb188ff5c089454b; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sys_task_log
    ADD CONSTRAINT "FK_f4d9c36052fdb188ff5c089454b" FOREIGN KEY (task_id) REFERENCES public.sys_task(id);


--
-- PostgreSQL database dump complete
--


