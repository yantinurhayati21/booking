-- btree_gist lets one exclusion constraint combine "same court" (=) with
-- "overlapping time range" (&&).
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE users (
    id            BIGSERIAL PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    phone         TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE courts (
    id              BIGSERIAL PRIMARY KEY,
    name            TEXT NOT NULL,
    sport           TEXT NOT NULL CHECK (sport IN ('futsal', 'badminton', 'basket', 'ruang')),
    description     TEXT NOT NULL DEFAULT '',
    price_hour      BIGINT NOT NULL CHECK (price_hour > 0),
    peak_price_hour BIGINT NOT NULL CHECK (peak_price_hour >= price_hour),
    active          BOOLEAN NOT NULL DEFAULT true,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX courts_name_key ON courts (lower(name));

CREATE TABLE bookings (
    id              BIGSERIAL PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    court_id        BIGINT NOT NULL REFERENCES courts(id),
    user_id         BIGINT REFERENCES users(id),          -- null for walk-in bookings made by staff
    customer_name   TEXT NOT NULL,
    customer_phone  TEXT NOT NULL DEFAULT '',
    starts_at       TIMESTAMPTZ NOT NULL,
    ends_at         TIMESTAMPTZ NOT NULL,
    hours           INTEGER NOT NULL CHECK (hours BETWEEN 1 AND 4),
    total           BIGINT NOT NULL CHECK (total >= 0),
    status          TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'expired')),
    hold_expires_at TIMESTAMPTZ,                          -- pending bookings are held until paid
    paid_at         TIMESTAMPTZ,
    confirmed_by    BIGINT REFERENCES users(id),
    cancel_reason   TEXT,
    cancelled_by    BIGINT REFERENCES users(id),
    cancelled_at    TIMESTAMPTZ,
    note            TEXT NOT NULL DEFAULT '',
    created_by      BIGINT NOT NULL REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at),
    -- The rule that matters most: two active bookings on the same court can
    -- never overlap. The database enforces it, so it holds even when two
    -- requests arrive at the same moment.
    CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
        court_id WITH =,
        tstzrange(starts_at, ends_at, '[)') WITH &&
    ) WHERE (status IN ('pending', 'confirmed'))
);

CREATE INDEX bookings_starts_at_idx ON bookings (starts_at);
CREATE INDEX bookings_user_idx ON bookings (user_id, starts_at DESC);
CREATE INDEX bookings_pending_idx ON bookings (hold_expires_at) WHERE status = 'pending';
