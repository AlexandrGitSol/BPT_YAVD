CREATE TABLE service_accounts (
  session_id uuid NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
  role "ServiceRole" NOT NULL,
  balance integer NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, role)
);
ALTER TABLE media_requests ADD COLUMN refunded_at timestamp(3);
UPDATE media_requests SET refunded_at = created_at WHERE status = 'REJECTED' AND price > 0;
INSERT INTO service_accounts(session_id, role, balance)
SELECT session_id, 'MEDIA_ADMIN', SUM(price)::integer FROM media_requests
WHERE refunded_at IS NULL GROUP BY session_id;
