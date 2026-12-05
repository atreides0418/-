export function up(pgm){pgm.sql(`
  REVOKE DELETE ON user_consents,posts FROM hannamgai_app;
  CREATE FUNCTION purge_withdrawn_content(target uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  BEGIN
    IF NOT EXISTS(SELECT 1 FROM public.users u JOIN public.account_deletions d ON d.user_id=u.id
      WHERE u.id=target AND u.status='withdrawn' AND d.status='pending') THEN
      RAISE EXCEPTION 'Withdrawal required' USING ERRCODE='42501';
    END IF;
    DELETE FROM public.user_consents WHERE user_id=target;
    DELETE FROM public.posts WHERE author_user_id=target AND restaurant_id IS NULL;
  END $$;
  REVOKE EXECUTE ON FUNCTION purge_withdrawn_content(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION purge_withdrawn_content(uuid) TO hannamgai_app;
`);}
export function down(){throw new Error('Automatic rollback of deletion permissions is disabled.');}
