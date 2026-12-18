BEGIN;

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE email_login_codes (
    email text PRIMARY KEY,
    nonce text NOT NULL,
    code_digest text NOT NULL,
    requested_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
);

CREATE INDEX email_login_codes_requested_idx ON email_login_codes (requested_at);

CREATE TABLE sessions (
    token_digest text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);

CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE walks (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    city_id uuid NOT NULL REFERENCES cities(id),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'completed')),
    start_lat double precision NOT NULL CHECK (start_lat BETWEEN -90 AND 90),
    start_lng double precision NOT NULL CHECK (start_lng BETWEEN -180 AND 180),
    start_source text NOT NULL CHECK (start_source IN ('gps', 'map')),
    time_budget_min integer CHECK (time_budget_min BETWEEN 1 AND 720),
    plan_version integer NOT NULL DEFAULT 1 CHECK (plan_version > 0),
    route jsonb NOT NULL CHECK (jsonb_typeof(route) = 'object'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    completed_at timestamptz,
    CHECK (
        (status = 'draft' AND started_at IS NULL AND completed_at IS NULL)
        OR (status = 'active' AND started_at IS NOT NULL AND completed_at IS NULL)
        OR (status = 'completed' AND started_at IS NOT NULL AND completed_at IS NOT NULL AND completed_at >= started_at)
    )
);

CREATE INDEX walks_user_updated_idx ON walks (user_id, updated_at DESC);
CREATE UNIQUE INDEX walks_one_active_per_user ON walks (user_id) WHERE status = 'active';

CREATE TABLE walk_stops (
    walk_id uuid NOT NULL REFERENCES walks(id) ON DELETE CASCADE,
    place_id uuid NOT NULL REFERENCES places(id),
    position integer NOT NULL CHECK (position > 0),
    visited_at timestamptz,
    visit_version integer NOT NULL DEFAULT 0 CHECK (visit_version >= 0),
    PRIMARY KEY (walk_id, place_id),
    UNIQUE (walk_id, position)
);

COMMIT;
