export function up(pgm) {
  pgm.sql(`
    CREATE TABLE media_ownership (
      storage_key text PRIMARY KEY,
      owner_kind text NOT NULL CHECK(owner_kind IN ('user','restaurant')),
      owner_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX media_ownership_owner ON media_ownership(owner_kind,owner_id);
    CREATE TABLE account_deletions (
      id uuid PRIMARY KEY,
      user_id uuid UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
      upload_root text NOT NULL,
      status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','complete')),
      attempts integer NOT NULL DEFAULT 0,
      last_error text,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      completed_at timestamptz,
      CHECK ((status='pending' AND user_id IS NOT NULL AND completed_at IS NULL) OR
        (status='complete' AND user_id IS NULL AND completed_at IS NOT NULL))
    );
    CREATE INDEX account_deletions_pending ON account_deletions(created_at) WHERE status='pending';
    -- Records current references and every subsequent replacement. Never infer ownership
    -- of old unreferenced files from their directory name.
    CREATE FUNCTION remember_media(k text, kind text, owner uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
    BEGIN
      IF k IS NULL THEN RETURN; END IF;
      INSERT INTO public.media_ownership(storage_key,owner_kind,owner_id) VALUES(k,kind,owner)
        ON CONFLICT(storage_key) DO NOTHING;
      IF NOT EXISTS(SELECT 1 FROM public.media_ownership WHERE storage_key=k AND owner_kind=kind AND owner_id=owner) THEN
        RAISE EXCEPTION 'Media ownership conflict' USING ERRCODE='23514';
      END IF;
    END $$;
    CREATE FUNCTION track_media_owner() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
    DECLARE kind text; owner uuid;
    BEGIN
      IF TG_TABLE_NAME='customer_profiles' THEN
        PERFORM public.remember_media(NEW.avatar_key,'user',NEW.user_id);
      ELSIF TG_TABLE_NAME='restaurants' THEN
        PERFORM public.remember_media(NEW.profile_image_key,'restaurant',NEW.id);
        PERFORM public.remember_media(NEW.background_image_key,'restaurant',NEW.id);
      ELSIF TG_TABLE_NAME='restaurant_menus' THEN
        PERFORM public.remember_media(NEW.image_key,'restaurant',NEW.restaurant_id);
      ELSE
        SELECT CASE WHEN restaurant_id IS NULL THEN 'user' ELSE 'restaurant' END,
          coalesce(restaurant_id,author_user_id) INTO kind,owner FROM public.posts WHERE id=NEW.post_id;
        PERFORM public.remember_media(NEW.storage_key,kind,owner);
        PERFORM public.remember_media(NEW.thumbnail_key,kind,owner);
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER profiles_media_owner AFTER INSERT OR UPDATE OF avatar_key ON customer_profiles FOR EACH ROW EXECUTE FUNCTION track_media_owner();
    CREATE TRIGGER restaurants_media_owner AFTER INSERT OR UPDATE OF profile_image_key,background_image_key ON restaurants FOR EACH ROW EXECUTE FUNCTION track_media_owner();
    CREATE TRIGGER menus_media_owner AFTER INSERT OR UPDATE OF image_key ON restaurant_menus FOR EACH ROW EXECUTE FUNCTION track_media_owner();
    CREATE TRIGGER posts_media_owner AFTER INSERT ON post_media FOR EACH ROW EXECUTE FUNCTION track_media_owner();
    SELECT remember_media(avatar_key,'user',user_id) FROM customer_profiles;
    SELECT remember_media(profile_image_key,'restaurant',id),remember_media(background_image_key,'restaurant',id) FROM restaurants;
    SELECT remember_media(image_key,'restaurant',restaurant_id) FROM restaurant_menus;
    SELECT remember_media(m.storage_key,CASE WHEN p.restaurant_id IS NULL THEN 'user' ELSE 'restaurant' END,coalesce(p.restaurant_id,p.author_user_id)),
      remember_media(m.thumbnail_key,CASE WHEN p.restaurant_id IS NULL THEN 'user' ELSE 'restaurant' END,coalesce(p.restaurant_id,p.author_user_id))
      FROM post_media m JOIN posts p ON p.id=m.post_id;
    GRANT SELECT,INSERT,UPDATE,DELETE ON account_deletions TO hannamgai_app;
    GRANT SELECT,DELETE ON media_ownership TO hannamgai_app;
    GRANT DELETE ON user_consents,posts TO hannamgai_app;
    REVOKE EXECUTE ON FUNCTION remember_media(text,text,uuid),track_media_owner() FROM PUBLIC;
  `);
}
export function down(){throw new Error('Deletion history must not be automatically destroyed.');}
