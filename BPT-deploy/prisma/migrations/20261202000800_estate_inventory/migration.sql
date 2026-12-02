CREATE TABLE estates (
 id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES corporations(id), template_id uuid NOT NULL REFERENCES object_types(id),
 purchase_price integer NOT NULL, base_income integer NOT NULL, tile_id uuid UNIQUE REFERENCES map_tiles(id),
 level integer NOT NULL DEFAULT 1, operating_cycles integer NOT NULL DEFAULT 0, first_quarter integer,
 tenant_id uuid REFERENCES corporations(id), last_rental_quarter integer, retired boolean NOT NULL DEFAULT false
);
CREATE INDEX estates_session_id_idx ON estates(session_id);
CREATE TABLE estate_orders (
 id uuid PRIMARY KEY, estate_id uuid NOT NULL REFERENCES estates(id) ON DELETE CASCADE,
 kind text NOT NULL, status text NOT NULL DEFAULT 'OPEN', owner_id uuid NOT NULL REFERENCES corporations(id),
 price integer NOT NULL DEFAULT 0, duration integer NOT NULL DEFAULT 0, tile_id uuid REFERENCES map_tiles(id),
 buyer_id uuid REFERENCES corporations(id), created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX estate_one_open_order ON estate_orders(estate_id) WHERE status='OPEN';
CREATE TABLE estate_actions (
 session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE, operation_key text NOT NULL,
 actor text NOT NULL, payload text NOT NULL, estate_id uuid NOT NULL REFERENCES estates(id) ON DELETE CASCADE,
 PRIMARY KEY(session_id,operation_key)
);
