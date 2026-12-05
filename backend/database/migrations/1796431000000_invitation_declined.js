export function up(pgm) {
  pgm.sql(`ALTER TABLE restaurant_invitations DROP CONSTRAINT restaurant_invitations_status_check;
    ALTER TABLE restaurant_invitations ADD CONSTRAINT restaurant_invitations_status_check
    CHECK (status IN ('pending','accepted','revoked','expired','declined'));`);
}
export function down(){throw new Error('Automatic removal of invitation history states is disabled.');}
