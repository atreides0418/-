export function up(pgm) {
  pgm.sql(`
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    CREATE TABLE users (
      id uuid PRIMARY KEY,
      email text NOT NULL CHECK (btrim(email) <> ''),
      email_key text NOT NULL UNIQUE CHECK (btrim(email_key) <> ''),
      nickname text NOT NULL CHECK (char_length(btrim(nickname)) BETWEEN 2 AND 20),
      nickname_key text NOT NULL UNIQUE CHECK (btrim(nickname_key) <> ''),
      password_hash text NOT NULL CHECK (btrim(password_hash) <> ''),
      account_type text NOT NULL CHECK (account_type IN ('guest','operator')),
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended','withdrawn')),
      email_verified_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (id, account_type),
      CHECK (status <> 'active' OR email_verified_at IS NOT NULL)
    );
    CREATE INDEX users_pending_created ON users(created_at) WHERE status='pending';

    CREATE TABLE customer_profiles (
      user_id uuid PRIMARY KEY,
      account_type text NOT NULL DEFAULT 'guest' CHECK (account_type='guest'),
      bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 150),
      avatar_key text,
      background text NOT NULL DEFAULT 'tomato' CHECK (background IN ('tomato','peach','sage','plum')),
      avatar_border text NOT NULL DEFAULT 'color' CHECK (avatar_border IN ('color','double','basic','pink','none')),
      crop_zoom numeric(3,2) NOT NULL DEFAULT 1 CHECK (crop_zoom BETWEEN 1 AND 2.5),
      crop_x smallint NOT NULL DEFAULT 0 CHECK (crop_x BETWEEN -50 AND 50),
      crop_y smallint NOT NULL DEFAULT 0 CHECK (crop_y BETWEEN -50 AND 50),
      updated_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (user_id,account_type) REFERENCES users(id,account_type) ON UPDATE RESTRICT ON DELETE CASCADE
    );

    CREATE TABLE restaurants (
      id uuid PRIMARY KEY,
      handle text NOT NULL CHECK (btrim(handle) <> ''),
      handle_key text NOT NULL UNIQUE CHECK (btrim(handle_key) <> ''),
      name text NOT NULL CHECK (btrim(name) <> ''),
      description text NOT NULL DEFAULT '',
      profile_image_key text,
      background_image_key text,
      status text NOT NULL DEFAULT 'pending_verification'
        CHECK (status IN ('pending_verification','active','rejected','suspended','closed')),
      verified_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (status <> 'active' OR verified_at IS NOT NULL)
    );
    CREATE INDEX restaurants_status_created ON restaurants(status,created_at);

    CREATE TABLE restaurant_members (
      restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON UPDATE RESTRICT ON DELETE CASCADE,
      user_id uuid NOT NULL,
      account_type text NOT NULL DEFAULT 'operator' CHECK (account_type='operator'),
      role text NOT NULL CHECK (role IN ('owner','manager')),
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (restaurant_id,user_id),
      FOREIGN KEY (user_id,account_type) REFERENCES users(id,account_type) ON UPDATE RESTRICT ON DELETE RESTRICT
    );
    CREATE INDEX restaurant_members_user ON restaurant_members(user_id,restaurant_id);

    CREATE TABLE restaurant_menus (
      id uuid PRIMARY KEY,
      restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON UPDATE RESTRICT ON DELETE CASCADE,
      name text NOT NULL CHECK (btrim(name) <> ''),
      description text NOT NULL DEFAULT '',
      price bigint CHECK (price >= 0),
      image_key text,
      sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX restaurant_menus_order ON restaurant_menus(restaurant_id,sort_order,id);

    CREATE TABLE legal_documents (
      type text NOT NULL CHECK (btrim(type) <> ''),
      version text NOT NULL CHECK (btrim(version) <> ''),
      audience text NOT NULL DEFAULT 'all' CHECK (audience IN ('all','guest','operator')),
      required boolean NOT NULL,
      content_key text NOT NULL CHECK (btrim(content_key) <> ''),
      content_sha256 bytea NOT NULL CHECK (octet_length(content_sha256)=32),
      published_at timestamptz,
      effective_from timestamptz,
      effective_until timestamptz,
      PRIMARY KEY (type,version),
      CHECK (published_at IS NULL OR effective_from IS NOT NULL),
      CHECK (effective_until IS NULL OR (effective_from IS NOT NULL AND effective_until > effective_from))
    );
    CREATE INDEX legal_documents_effective ON legal_documents(type,audience,effective_from);

    CREATE TABLE user_consents (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
      document_type text NOT NULL,
      document_version text NOT NULL,
      agreed boolean NOT NULL,
      recorded_at timestamptz NOT NULL DEFAULT now(),
      source text NOT NULL CHECK (source IN ('guest_signup','operator_signup','settings','reconsent')),
      operation_id uuid NOT NULL,
      FOREIGN KEY (document_type,document_version) REFERENCES legal_documents(type,version) ON UPDATE RESTRICT ON DELETE RESTRICT,
      UNIQUE (user_id,document_type,document_version,operation_id)
    );
    CREATE INDEX user_consents_latest ON user_consents(user_id,document_type,id DESC);

    -- connect-pg-simple writes exactly sid, sess and expire. user_id is derived.
    CREATE TABLE auth_sessions (
      sid varchar PRIMARY KEY,
      sess json NOT NULL,
      expire timestamp(6) NOT NULL,
      user_id uuid GENERATED ALWAYS AS ((sess->>'userId')::uuid) STORED
        REFERENCES users(id) ON UPDATE RESTRICT ON DELETE CASCADE,
      CHECK (user_id IS NOT NULL)
    );
    CREATE INDEX auth_sessions_expire ON auth_sessions(expire);
    CREATE INDEX auth_sessions_user ON auth_sessions(user_id);

    CREATE TABLE auth_tokens (
      token_digest bytea PRIMARY KEY CHECK (octet_length(token_digest)=32),
      user_id uuid NOT NULL REFERENCES users(id) ON UPDATE RESTRICT ON DELETE CASCADE,
      purpose text NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
      target_email_key text NOT NULL CHECK (btrim(target_email_key) <> ''),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      revoked_at timestamptz,
      CHECK (expires_at > created_at),
      CHECK (consumed_at IS NULL OR consumed_at >= created_at),
      CHECK (revoked_at IS NULL OR revoked_at >= created_at),
      CHECK (consumed_at IS NULL OR revoked_at IS NULL)
    );
    CREATE UNIQUE INDEX auth_tokens_live ON auth_tokens(user_id,purpose)
      WHERE consumed_at IS NULL AND revoked_at IS NULL;
    CREATE INDEX auth_tokens_expiry ON auth_tokens(expires_at);
    CREATE INDEX auth_tokens_user ON auth_tokens(user_id,purpose);

    CREATE TABLE restaurant_invitations (
      id uuid PRIMARY KEY,
      restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON UPDATE RESTRICT ON DELETE CASCADE,
      invited_by uuid NOT NULL REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
      invitee_user_id uuid NOT NULL REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
      token_digest bytea NOT NULL UNIQUE CHECK (octet_length(token_digest)=32),
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked','expired')),
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      resolved_at timestamptz,
      CHECK (expires_at > created_at),
      CHECK ((status='pending' AND resolved_at IS NULL) OR (status<>'pending' AND resolved_at >= created_at AND resolved_at IS NOT NULL))
    );
    CREATE UNIQUE INDEX restaurant_invitations_pending ON restaurant_invitations(restaurant_id,invitee_user_id) WHERE status='pending';
    CREATE INDEX restaurant_invitations_target ON restaurant_invitations(invitee_user_id,status);
    CREATE INDEX restaurant_invitations_inviter ON restaurant_invitations(invited_by);
    CREATE INDEX restaurant_invitations_expiry ON restaurant_invitations(expires_at) WHERE status='pending';

    CREATE FUNCTION protect_user_type() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.account_type IS DISTINCT FROM OLD.account_type OR NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'Account identity and type are immutable' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER users_immutable BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION protect_user_type();

    CREATE FUNCTION require_guest_profile() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE target uuid;
    BEGIN
      IF TG_TABLE_NAME='users' THEN target := NEW.id;
      ELSE target := OLD.user_id;
      END IF;
      IF EXISTS (SELECT 1 FROM users WHERE id=target AND account_type='guest')
        AND NOT EXISTS (SELECT 1 FROM customer_profiles WHERE user_id=target) THEN
        RAISE EXCEPTION 'Guest profile is required at commit' USING ERRCODE='23514';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER users_profile_required AFTER INSERT OR UPDATE ON users
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_guest_profile();
    CREATE CONSTRAINT TRIGGER profiles_required AFTER DELETE OR UPDATE ON customer_profiles
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_guest_profile();

    CREATE FUNCTION protect_used_document() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM user_consents WHERE document_type=OLD.type AND document_version=OLD.version)
        AND ROW(NEW.type,NEW.version,NEW.audience,NEW.required,NEW.content_key,NEW.content_sha256,NEW.published_at,NEW.effective_from)
          IS DISTINCT FROM ROW(OLD.type,OLD.version,OLD.audience,OLD.required,OLD.content_key,OLD.content_sha256,OLD.published_at,OLD.effective_from) THEN
        RAISE EXCEPTION 'Consented document content is immutable' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER legal_documents_immutable BEFORE UPDATE ON legal_documents
      FOR EACH ROW EXECUTE FUNCTION protect_used_document();

    CREATE FUNCTION protect_invitation_resolution() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'pending' AND NEW IS DISTINCT FROM OLD THEN
        RAISE EXCEPTION 'Resolved invitation is immutable' USING ERRCODE='23514';
      END IF;
      IF ROW(NEW.id,NEW.restaurant_id,NEW.invited_by,NEW.invitee_user_id,NEW.token_digest)
        IS DISTINCT FROM ROW(OLD.id,OLD.restaurant_id,OLD.invited_by,OLD.invitee_user_id,OLD.token_digest) THEN
        RAISE EXCEPTION 'Invitation identity is immutable' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER invitations_resolution BEFORE UPDATE ON restaurant_invitations
      FOR EACH ROW EXECUTE FUNCTION protect_invitation_resolution();

    GRANT USAGE ON SCHEMA public TO hannamgai_app;
    GRANT SELECT,INSERT,UPDATE,DELETE ON users,customer_profiles,restaurants,restaurant_members,
      restaurant_menus,auth_sessions,auth_tokens,restaurant_invitations TO hannamgai_app;
    GRANT SELECT ON legal_documents TO hannamgai_app;
    GRANT SELECT,INSERT ON user_consents TO hannamgai_app;
    GRANT USAGE,SELECT ON SEQUENCE user_consents_id_seq TO hannamgai_app;
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
  `);
}

export function down() {
  throw new Error('Automatic schema destruction is disabled. Prepare a reviewed recovery migration.');
}
