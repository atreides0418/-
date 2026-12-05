export function up(pgm) {
  pgm.sql(`
    ALTER TABLE users DROP CONSTRAINT users_check;
    ALTER TABLE users ALTER COLUMN status SET DEFAULT 'active';
    UPDATE users SET status='active',updated_at=clock_timestamp() WHERE status='pending';
    UPDATE auth_tokens SET revoked_at=clock_timestamp()
      WHERE purpose='verify_email' AND consumed_at IS NULL AND revoked_at IS NULL;
  `);
}
export function down(){throw new Error('Do not automatically deactivate existing accounts.');}
