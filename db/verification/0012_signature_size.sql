-- A verdict signed post-quantum (arl-pq/1, ML-DSA-87) carries a 4,627-byte signature and a
-- 2,592-byte public key: about 15,000 characters as stored. The signatures table allowed 4,096, so
-- the database refused every such verdict. SQLite cannot change a CHECK in place: the table is
-- made again with room for the largest body the queue reads (32 KiB), the rows are copied, and the
-- first table stays as signatures_v1.
CREATE TABLE signatures_v2 (
  request_id TEXT NOT NULL REFERENCES requests (request_id),
  signer TEXT NOT NULL CHECK (signer GLOB '0x[0-9a-f]*' AND length(signer) = 42),
  verdict TEXT NOT NULL CHECK (length(verdict) <= 65536),
  posted_at INTEGER NOT NULL,
  PRIMARY KEY (request_id, signer)
);
INSERT INTO signatures_v2 (request_id, signer, verdict, posted_at)
  SELECT request_id, signer, verdict, posted_at FROM signatures;
DROP INDEX IF EXISTS signatures_posted_at_idx;
ALTER TABLE signatures RENAME TO signatures_v1;
ALTER TABLE signatures_v2 RENAME TO signatures;
CREATE INDEX IF NOT EXISTS signatures_posted_at_idx ON signatures (posted_at);
