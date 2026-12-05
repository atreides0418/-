export function up(pgm) {
  pgm.sql(`
    CREATE TABLE posts (
      id uuid PRIMARY KEY,
      author_user_id uuid NOT NULL,
      author_account_type text NOT NULL CHECK (author_account_type IN ('guest','operator')),
      restaurant_id uuid REFERENCES restaurants(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
      caption text NOT NULL DEFAULT '' CHECK (char_length(caption)<=2000),
      status text NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden','deleted')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY(author_user_id,author_account_type) REFERENCES users(id,account_type) ON UPDATE RESTRICT ON DELETE RESTRICT,
      CHECK ((author_account_type='guest' AND restaurant_id IS NULL) OR (author_account_type='operator' AND restaurant_id IS NOT NULL))
    );
    CREATE INDEX posts_feed ON posts(created_at DESC,id DESC) WHERE status='published';
    CREATE INDEX posts_author ON posts(author_user_id,created_at DESC,id DESC);
    CREATE INDEX posts_restaurant ON posts(restaurant_id,created_at DESC,id DESC) WHERE restaurant_id IS NOT NULL;
    CREATE TABLE post_media (
      id uuid PRIMARY KEY,
      post_id uuid NOT NULL REFERENCES posts(id) ON UPDATE RESTRICT ON DELETE CASCADE,
      media_type text NOT NULL CHECK (media_type IN ('image','video')),
      storage_key text NOT NULL UNIQUE CHECK (storage_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\\.(webp|mp4)$'),
      thumbnail_key text CHECK (thumbnail_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\\.webp$'),
      sort_order integer NOT NULL CHECK (sort_order>=0),
      width integer NOT NULL CHECK (width>0), height integer NOT NULL CHECK (height>0),
      byte_size bigint NOT NULL CHECK (byte_size>0),
      duration_ms integer CHECK (duration_ms>0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(post_id,sort_order),
      CHECK ((media_type='image' AND duration_ms IS NULL AND thumbnail_key IS NULL AND storage_key LIKE '%.webp') OR
             (media_type='video' AND duration_ms IS NOT NULL AND thumbnail_key IS NOT NULL AND storage_key LIKE '%.mp4'))
    );
    CREATE FUNCTION posts_identity_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF ROW(NEW.id,NEW.author_user_id,NEW.author_account_type,NEW.restaurant_id,NEW.created_at)
        IS DISTINCT FROM ROW(OLD.id,OLD.author_user_id,OLD.author_account_type,OLD.restaurant_id,OLD.created_at)
        OR (OLD.status='deleted' AND NEW IS DISTINCT FROM OLD) THEN
        RAISE EXCEPTION 'Post identity and deleted records are immutable' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER posts_identity BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION posts_identity_immutable();
    GRANT SELECT,INSERT ON posts,post_media TO hannamgai_app;
    GRANT UPDATE(caption,status,updated_at) ON posts TO hannamgai_app;
    REVOKE EXECUTE ON FUNCTION posts_identity_immutable() FROM PUBLIC;
  `);
}
export function down(){throw new Error('Post history must not be automatically destroyed.');}
