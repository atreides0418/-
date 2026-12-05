export function up(pgm) {
  pgm.sql(`
    ALTER TABLE users ADD COLUMN auth_version bigint NOT NULL DEFAULT 0 CHECK (auth_version >= 0);
    CREATE FUNCTION bump_auth_version() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF ROW(NEW.password_hash,NEW.status,NEW.email_key) IS DISTINCT FROM ROW(OLD.password_hash,OLD.status,OLD.email_key) THEN
        NEW.auth_version := OLD.auth_version + 1;
      ELSIF NEW.auth_version IS DISTINCT FROM OLD.auth_version THEN
        RAISE EXCEPTION 'Authentication version is server managed' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER users_auth_version BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION bump_auth_version();
    REVOKE EXECUTE ON FUNCTION bump_auth_version() FROM PUBLIC;
  `);
}
export function down() { throw new Error('Automatic rollback of authentication state is disabled.'); }
