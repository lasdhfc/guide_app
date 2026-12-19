BEGIN;
ALTER TABLE users ADD COLUMN password_salt bytea, ADD COLUMN password_hash bytea;
ALTER TABLE users ADD CONSTRAINT users_password_pair CHECK (
    (password_salt IS NULL AND password_hash IS NULL) OR
    (password_salt IS NOT NULL AND password_hash IS NOT NULL AND octet_length(password_salt) = 16 AND octet_length(password_hash) = 32)
);
COMMIT;
